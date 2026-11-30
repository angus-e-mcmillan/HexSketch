"""Per-question-type marks and the per-condition diagnostics, for Figure S4 and Table S2.

Reads the run records and writes one JSON object to stdout:

  types  one entry per question type, with each model's share of that type's marks by condition
  diag   one entry per model, with the resource use and failure counts of each condition

Marks are reported as a share of the marks available within the type, because the examination is
not balanced across types: reaction carries 116 of the 285 marks and route 15.
"""
import collections
import json
import os
import statistics
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runs import CONDITIONS, RUNS  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
BENCH = os.path.dirname(HERE)
TYPES = ['reaction', 'multistep', 'mechanism', 'retrosynthesis', 'route', 'structure', 'analysis', 'hazard']

questions = {}
with open(os.path.join(BENCH, 'questions-final.jsonl')) as fh:
    for line in fh:
        q = json.loads(line)
        questions[q['id']] = q

available = collections.Counter()
count = collections.Counter()
for q in questions.values():
    available[q['type']] += q['marks']
    count[q['type']] += 1

records = {}
for run, label in RUNS:
    path = os.path.join(BENCH, 'out', run, 'records.jsonl')
    with open(path) as fh:
        records[label] = [json.loads(line) for line in fh]

out = {'models': [label for _, label in RUNS], 'types': [], 'diag': []}

for t in TYPES:
    entry = {'type': t, 'outOf': available[t], 'n': count[t], 'models': {}}
    for _, label in RUNS:
        got = collections.defaultdict(float)
        seen = collections.defaultdict(int)
        for r in records[label]:
            if r.get('error') or questions[r['id']]['type'] != t:
                continue
            got[r['condition']] += r.get('marks') or 0
            seen[r['condition']] += 1
        # Several repeats per question: divide by how many were answered, not by the repeat count,
        # so that a model missing a repeat is not reported as having scored zero on it.
        entry['models'][label] = {
            c: round(100 * got[c] / (available[t] * max(1, seen[c]) / count[t]), 1) if seen[c] else 0.0
            for c in CONDITIONS
        }
    out['types'].append(entry)

for _, label in RUNS:
    d = {'model': label, 'conds': {}}
    for c in CONDITIONS:
        rs = [r for r in records[label] if r['condition'] == c]
        ok = [r for r in rs if not r.get('error')]
        n = max(1, len(ok))
        secs = sorted(r['ms'] / 1000 for r in ok)
        d['conds'][c] = {
            'failed': sum(1 for r in rs if r.get('error')),
            'cutOff': sum(1 for r in ok if r.get('cutOff')),
            'noAnswer': sum(1 for r in ok if not r.get('answer')),
            'refused': sum(1 for r in ok if r.get('refused')),
            'stereo': sum(1 for r in ok if r.get('stereo')),
            'invalid': sum(1 for r in ok if r.get('valid') is False),
            'thinking': round(sum(r['tokens'].get('reasoning', 0) for r in ok) / n),
            'output': round(sum(r['tokens']['completion'] for r in ok) / n),
            'input': round(sum(r['tokens']['prompt'] for r in ok) / n),
            'cached': round(sum(r['tokens'].get('cached') or 0 for r in ok) / n),
            'cost': round(sum(r['cost'] for r in ok) / n, 5),
            'total': round(sum(r['cost'] for r in ok), 2),
            'median_s': round(statistics.median(secs), 1) if secs else 0,
            'rounds': round(sum(r['rounds'] for r in ok) / n, 2),
            'tools': round(sum(len(r['tools']) for r in ok) / n, 2),
        }
    out['diag'].append(d)

print(json.dumps(out))
