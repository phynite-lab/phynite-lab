from __future__ import annotations

import hashlib
import io
import tempfile
import threading
import unittest
from decimal import Decimal
from unittest.mock import patch
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

from backend.local_api.sqlite_store import SQLiteTable, StorageError, unpack
from backend.local_api.filesystem_store import FilesystemObjects


class LocalPersistenceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(); self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name); self.table = SQLiteTable(self.root / "metadata.sqlite")
        self.objects = FilesystemObjects(self.root / "artifacts", self.table, "local", "http://127.0.0.1:9000", b"test-key")

    def test_records_survive_restart_without_precision_loss(self):
        value = {"PK": "owner", "SK": "project", "revision": Decimal("1.123456789123456789"), "raw": b"raw", "tags": {"a", "b"}}
        self.table.put_item(Item=value)
        reopened = SQLiteTable(self.root / "metadata.sqlite")
        self.assertEqual(reopened.get_item(Key=value)["Item"], value)

    def test_compare_and_swap_serializes_independent_connections(self):
        self.table.put_item(Item={"PK": "o", "SK": "job", "status": "QUEUED"})
        barrier = threading.Barrier(8)
        def claim(index):
            table = SQLiteTable(self.root / "metadata.sqlite"); barrier.wait()
            try:
                table.update_item(Key={"PK": "o", "SK": "job"}, ConditionExpression="#s = :queued", UpdateExpression="SET #s = :running, worker = :worker", ExpressionAttributeNames={"#s": "status"}, ExpressionAttributeValues={":queued": "QUEUED", ":running": "RUNNING", ":worker": index})
                return True
            except StorageError:
                return False
        with ThreadPoolExecutor(max_workers=8) as pool:
            self.assertEqual(sum(pool.map(claim, range(8))), 1)

    def test_transaction_rolls_back_all_previous_writes(self):
        self.table.put_item(Item={"PK": "o", "SK": "p", "revision": 2})
        with self.assertRaises(StorageError) as failed:
            self.table.meta.client.transact_write_items(TransactItems=[
                {"Put": {"TableName": self.table.name, "Item": {"PK": "o", "SK": "new"}}},
                {"ConditionCheck": {"TableName": self.table.name, "Key": {"PK": "o", "SK": "p"}, "ConditionExpression": "revision = :expected", "ExpressionAttributeValues": {":expected": 1}}},
            ])
        self.assertEqual(failed.exception.response["CancellationReasons"][1]["Code"], "ConditionalCheckFailed")
        self.assertNotIn("Item", self.table.get_item(Key={"PK": "o", "SK": "new"}))

    def test_queries_owner_indexes_pagination_and_filter(self):
        for i in range(4):
            self.table.put_item(Item={"PK": "owner-a" if i < 3 else "owner-b", "SK": f"PROJECT#{i}", "revision": i})
        request = {"KeyConditionExpression": "PK = :owner AND begins_with(SK, :prefix)", "ExpressionAttributeValues": {":owner": "owner-a", ":prefix": "PROJECT#"}, "Limit": 2}
        first = self.table.query(**request); second = self.table.query(**request, ExclusiveStartKey=first["LastEvaluatedKey"])
        self.assertEqual(len(first["Items"]), 2); self.assertEqual(len(second["Items"]), 1)
        self.assertTrue(all(item["PK"] == "owner-a" for item in first["Items"] + second["Items"]))

    def test_status_queries_decode_only_the_requested_partition_and_literal_prefix(self):
        prefix = "RUN_%#π"
        for owner in ("a", "b"):
            for i, key in enumerate(("JOB", "RUN_X#π", prefix, prefix + "\0end", prefix + "\U0010ffffx", "Z")):
                self.table.put_item(Item={"PK": owner, "SK": key, "value": Decimal(i)})
        request = {"KeyConditionExpression": "PK = :pk AND begins_with(SK, :prefix)",
                   "ExpressionAttributeValues": {":pk": "a", ":prefix": prefix}, "ScanIndexForward": False}
        with patch("backend.local_api.sqlite_store.unpack", wraps=unpack) as decode:
            result = self.table.query(**request)
        self.assertEqual([row["value"] for row in result["Items"]], [4, 3, 2])
        self.assertEqual(decode.call_count, 3)
        # An aliased expression exercises the general parser for comparison.
        for value in (prefix, "", "RUN_", "absent", "JOB"):
            request["ExpressionAttributeValues"][":prefix"] = value
            general = {**request, "KeyConditionExpression": "#p = :pk AND begins_with(#s, :prefix)",
                       "ExpressionAttributeNames": {"#p": "PK", "#s": "SK"}}
            self.assertEqual(self.table.query(**request), self.table.query(**general))
        self.assertEqual(self.table.query(KeyConditionExpression="PK = :pk OR SK = :sk",
                          ExpressionAttributeValues={":pk": "a", ":sk": "Z"})["Count"], 7)

    def test_project_and_queue_queries_use_exact_keys_including_legacy_json(self):
        for key in ("GSI1", "GSI2"):
            self.table.put_item(Item={"PK": "owner", "SK": key, key + "PK": "PROJECT#A", key + "SK": "RUN#2"})
            self.table.put_item(Item={"PK": "owner", "SK": key + "-noise", "note": "PROJECT#A",
                                      key + "PK": "PROJECT#AB", key + "SK": "RUN#2"})
        for i in range(10):
            self.table.put_item(Item={"PK": "other", "SK": str(i)})
        with self.table.atomic() as db:
            db.execute("INSERT INTO records VALUES (?,?,?)", ("old", "key",
                       r'{"PK":"old","SK":"key","GSI1PK":"PROJECT\u0023A","GSI1SK":"RUN#1"}'))
        for index, key, count in (("ProjectIndex", "GSI1", 2), ("BatchIndex", "GSI2", 1)):
            request = {"IndexName": index, "ExpressionAttributeValues": {":id": "PROJECT#A", ":prefix": "RUN#"}}
            expression = key + "PK = :id AND begins_with(" + key + "SK, :prefix)"
            with patch("backend.local_api.sqlite_store.unpack", wraps=unpack) as decode:
                result = self.table.query(**request, KeyConditionExpression=expression)
            self.assertLess(decode.call_count, 10)
            self.assertEqual(result["Count"], count)
            self.assertEqual(result, self.table.query(**request, KeyConditionExpression="(" + expression + ")"))
            self.assertEqual(result["Items"][-1]["SK"], key)

    def test_update_nested_conditions_and_missing_comparisons(self):
        self.table.put_item(Item={"PK": "o", "SK": "j", "status": "QUEUED"})
        self.table.update_item(Key={"PK": "o", "SK": "j"}, ConditionExpression="(attribute_not_exists(lease) OR lease < :now) AND #s IN (:queued, :running)", UpdateExpression="SET started = if_not_exists(started, :now) ADD attempts :one", ExpressionAttributeNames={"#s": "status"}, ExpressionAttributeValues={":now": 10, ":queued": "QUEUED", ":running": "RUNNING", ":one": 1})
        self.assertEqual(self.table.get_item(Key={"PK": "o", "SK": "j"})["Item"]["attempts"], 1)
        with self.assertRaises(ValueError):
            self.table.update_item(Key={"PK": "o", "SK": "j"}, UpdateExpression="SET result = unsupported(:x)", ExpressionAttributeValues={":x": 1})

    def test_artifacts_stream_ranges_versioning_and_ticket_tamper(self):
        self.objects.put_object(Bucket="local", Key="projects/p/input", Body=io.BytesIO(b"abcdef"))
        version = hashlib.sha256(b"abcdef").hexdigest()
        self.objects.put_object(Bucket="local", Key="projects/p/input", Body=b"new")
        value = self.objects.get_object(Bucket="local", Key="projects/p/input", VersionId=version, Range="bytes=1-3")
        with value["Body"] as body:
            self.assertEqual(body.read(), b"bcd")
        url = self.objects.generate_presigned_url("get_object", Params={"Bucket": "local", "Key": "projects/p/input"})
        from urllib.parse import urlsplit, parse_qs
        token = parse_qs(urlsplit(url).query)["ticket"][0]
        self.assertEqual(self.objects.verify_ticket(token, "GET")["params"]["Key"], "projects/p/input")
        with self.assertRaises(StorageError):
            self.objects.verify_ticket(token + "x", "GET")
        with self.assertRaises(StorageError):
            self.objects.put_object(Bucket="local", Key="../../escape", Body=b"bad")

    def test_checksum_failure_keeps_previous_artifact(self):
        self.objects.put_object(Bucket="local", Key="input", Body=b"original")
        with self.assertRaises(StorageError):
            self.objects.put_object(Bucket="local", Key="input", Body=b"different", Metadata={"sha256": "0" * 64})
        with self.objects.get_object(Bucket="local", Key="input")["Body"] as body:
            self.assertEqual(body.read(), b"original")

    def test_newer_schema_is_not_downgraded(self):
        with self.table.connect() as connection:
            connection.execute("PRAGMA user_version=99")
        with self.assertRaisesRegex(RuntimeError, "newer Phynite"):
            SQLiteTable(self.root / "metadata.sqlite")


if __name__ == "__main__":
    unittest.main()
