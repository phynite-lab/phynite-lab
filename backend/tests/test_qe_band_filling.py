"""Protocol fixtures for QE occupation tails. These are not reference calculations."""
from __future__ import annotations

import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch


@unittest.skipUnless(importlib.util.find_spec("numpy") and importlib.util.find_spec("matplotlib"),
                     "requires the scientific Python runtime")
class QeBandFillingTests(unittest.TestCase):
    def summary(self, *, nelec="2", spin="false", fermi="0", first="-0.4 0.3", nks="2", nbnd="2",
                second="-0.5 0.13", left="1.0009 0.0004", right="1 0.0347"):
        compute = str(Path(__file__).resolve().parents[1] / "compute")
        with patch.object(sys, "path", [compute, *sys.path]):
            from results import _band_summary, _parse_qe_band_dataset
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "bands.xml"
            path.write_text(f"""<espresso><output><band_structure>
                <lsda>{spin}</lsda><noncolin>false</noncolin><spinorbit>false</spinorbit>
                <nks>{nks}</nks><nbnd>{nbnd}</nbnd><nelec>{nelec}</nelec><occupations_kind>smearing</occupations_kind>
                <fermi_energy units="eV">{fermi}</fermi_energy>
                <ks_energies><k_point>0 0 0</k_point><eigenvalues units="eV">{first}</eigenvalues>
                    <occupations>{left}</occupations></ks_energies>
                <ks_energies><k_point>0.5 0 0</k_point><eigenvalues units="eV">{second}</eigenvalues>
                    <occupations>{right}</occupations></ks_energies>
                </band_structure></output></espresso>""", encoding="utf-8")
            return _band_summary(*_parse_qe_band_dataset(path)[1:])

    def test_crossing_without_occupation_rows_never_invents_a_positive_gap(self):
        compute = str(Path(__file__).resolve().parents[1] / "compute")
        with patch.object(sys, "path", [compute, *sys.path]):
            import numpy as np
            from results import _band_summary
        bands = np.array([[-0.5, 0.4], [-0.6, -0.2]])
        data = _band_summary(bands, 0.0)
        self.assertEqual(data["bandGapEv"], 0.0)
        self.assertEqual(data["electronicCharacter"], "metallic")
        self.assertIsNone(_band_summary(bands, None)["bandGapEv"])

    def test_smearing_tails_do_not_close_a_separated_sampled_gap(self):
        data = self.summary()
        self.assertAlmostEqual(data["bandGapEv"], 0.53)
        self.assertEqual(data["electronicCharacter"], "indirect-gap")
        self.assertEqual((data["vbmKpointIndex"], data["cbmKpointIndex"]), (0, 1))
        self.assertEqual(data["bandGapScope"], "sampled-k-path")
        self.assertIs(data["fullBrillouinZoneGapVerified"], False)

    def test_switching_sides_of_fermi_in_one_band_is_a_crossing(self):
        for filling in ("1 0.85", "1 1"):
            with self.subTest(filling=filling):
                data = self.summary(second="-0.5 -0.2", right=filling)
                self.assertEqual(data["electronicCharacter"], "metallic")
                self.assertEqual(data["bandGapEv"], 0)

    def test_fractional_occupation_alone_cannot_establish_a_gap_or_a_metal(self):
        for case in ({"spin": "true"}, {"nelec": "1"}, {"nelec": "2.1"}, {"nelec": ""},
                     {"nelec": "4"}, {"fermi": ""}, {"fermi": "0.14"},
                     {"right": "1 0.5"}, {"left": "0.03 1"}):
            with self.subTest(case=case):
                data = self.summary(**case)
                self.assertEqual(data["electronicCharacter"], "undetermined")
                self.assertIsNone(data["bandGapEv"])

    def test_integer_occupations_remain_authoritative_for_a_rounded_fermi_level(self):
        data = self.summary(fermi="-0.4001", left="1 0", right="1 0")
        self.assertAlmostEqual(data["bandGapEv"], 0.53)

    def test_ragged_or_non_finite_band_evidence_cannot_be_silently_truncated(self):
        for case in ({"first": "-0.4"}, {"first": "-0.4 1e309"}, {"right": "1"}, {"right": "1 NaN"},
                     {"nks": "3"}, {"nbnd": "10"}, {"fermi": "nan"}):
            with self.subTest(case=case), self.assertRaises(ValueError):
                self.summary(**case)
