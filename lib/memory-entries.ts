type RecordRef = { id: string; sourceId?: string; metric?: { name: string; value: number; unit: string; tolerance: number } };

/** Attach comparisons only by the server-checked opaque id. Two jobs may
 * finish in the same second or have identical energy. Older rows stay apart. */
export function groupMeasurements<T extends RecordRef>(records: T[]) {
  const bySource = new Map<string, T[]>();
  for (const row of records) {
    if (!row.sourceId) bySource.set(row.id, []);
  }
  return records.flatMap(row => {
    const siblings = row.sourceId && bySource.get(row.sourceId);
    if (row.metric && siblings) {
      siblings.push(row);
      return [];
    }
    return [{ row, comparisons: bySource.get(row.id) ?? [] }];
  });
}
