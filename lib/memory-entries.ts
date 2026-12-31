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

type StudyMeasurement = {
  name: 'energy' | 'tempK' | 'pressureBar' | 'potentialEnergyEv';
  value: number; unit: string; standardError?: number;
};

/** Use the same unrounded readings in the list and its filter. A zero standard error is meaningful. */
export function studyReadings(measurement: StudyMeasurement | undefined, metrics: Record<StudyMeasurement['name'], string>,
  t: (en: string, id: string) => string = en => en) {
  if (!measurement) return [];
  const { name, value, unit, standardError } = measurement;
  const metric = metrics[name].toLowerCase();
  if (standardError === undefined) return [{ label: t('Latest ' + metric, metrics[name] + ' terakhir'), value, unit }];
  return [
    { label: t('Mean ', 'Rerata ') + metric, value, unit },
    { label: t('Standard error', 'Galat baku'), value: standardError, unit },
  ];
}
