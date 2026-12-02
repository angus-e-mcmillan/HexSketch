"""Scores, orientation and paired channel differences, with intervals, for Figures S1-S3.

Writes one JSON object to stdout:

  models            per model: score, orientation, cost and time for each condition
  pooled            paired differences between conditions, pooled over all models
  pooledOriented    orientation pooled over all models

A question's marks are the MEAN over its repeats, not the sum and not the last one: a model asked
three times earns three times the marks, and the paper is still out of 285. Getting this wrong is
silent -- the figure simply disagrees with the run's own summary -- so the totals produced here are
checked against results/<run>.json by `--check`.

The interval on a score is a bootstrap over the 69 questions: it answers "how much of this score is
the luck of which questions were set". The interval on a difference is bootstrapped over the same
questions paired within model, which is far tighter, because a question both channels answer alike
contributes nothing to it. The interval on a proportion is Wilson.
"""
import collections
import json
import math
import os
import random
import statistics
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runs import CONDITIONS as CONDS, LOCAL, RUNS  # noqa: E402

# --local reports the laptop-sized models instead of the paper's five, through the same bootstrap
# rather than a second implementation of it, so the two tiers' intervals mean the same thing.
if '--local' in sys.argv:
    RUNS = [(run, label) for run, label, *_ in LOCAL]

random.seed(7)
BENCH = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BOOT_SCORE, BOOT_DIFF = 2000, 4000


def wilson(k, n, z=1.96):
    if not n:
        return 0.0, 0.0, 0.0
    p = k / n
    d = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / d
    half = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return 100 * p, 100 * max(0.0, centre - half), 100 * min(1.0, centre + half)


def load(run):
    path = os.path.join(BENCH, 'out', run, 'records.jsonl')
    with open(path) as fh:
        return [json.loads(line) for line in fh if line.strip()]


models, pooled_diff, pooled_or = [], collections.defaultdict(list), collections.defaultdict(lambda: [0, 0])
for run, label in RUNS:
    recs = [r for r in load(run) if not r.get('error')]
    marks = collections.defaultdict(lambda: collections.defaultdict(list))
    prop = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, 0]))
    cost, secs = collections.defaultdict(list), collections.defaultdict(list)
    for r in recs:
        marks[r['id']][r['condition']].append(r.get('marks') or 0)
        cost[r['condition']].append(r['cost'])
        secs[r['condition']].append(r['ms'] / 1000)
        for m in ('oriented', 'consistent'):
            if r.get(m) is None:
                continue
            prop[r['condition']][m][1] += 1
            pooled_or[r['condition']][1] += 1 if m == 'oriented' else 0
            if r[m]:
                prop[r['condition']][m][0] += 1
                if m == 'oriented':
                    pooled_or[r['condition']][0] += 1
    qs = list(marks)
    mean = {q: {c: statistics.mean(v) for c, v in d.items()} for q, d in marks.items()}
    entry = {'model': label, 'questions': len(qs), 'score': {}, 'oriented': {}, 'consistent': {}, 'cost': {}, 'seconds': {}}
    for c in CONDS:
        obs = sum(mean[q].get(c, 0) for q in qs)
        draws = sorted(sum(mean[random.choice(qs)].get(c, 0) for _ in qs) for _ in range(BOOT_SCORE))
        entry['score'][c] = {'v': round(obs, 1), 'lo': round(draws[49], 1), 'hi': round(draws[1949], 1)}
        for m in ('oriented', 'consistent'):
            k, n = prop[c][m]
            p, lo, hi = wilson(k, n)
            entry[m][c] = {'v': round(p, 1), 'lo': round(lo, 1), 'hi': round(hi, 1), 'n': n}
        entry['cost'][c] = round(statistics.mean(cost[c]), 5) if cost[c] else 0
        entry['seconds'][c] = round(statistics.median(secs[c]), 1) if secs[c] else 0
    models.append(entry)
    for q in qs:
        for a, b in [('hexsketch', 'smiles'), ('smiles-tools', 'smiles'), ('hexsketch', 'smiles-tools'), ('name', 'smiles')]:
            if a in mean[q] and b in mean[q]:
                pooled_diff[f'{a}|{b}'].append(mean[q][a] - mean[q][b])

pooled = []
for key, diffs in pooled_diff.items():
    a, b = key.split('|')
    per_paper = len(diffs) / len(RUNS)          # questions per model, so the scale is one paper
    obs = sum(diffs) / len(RUNS)
    draws = sorted(sum(random.choice(diffs) for _ in diffs) / len(RUNS) for _ in range(BOOT_DIFF))
    pooled.append({'a': a, 'b': b, 'v': round(obs, 1), 'lo': round(draws[99], 1),
                   'hi': round(draws[3899], 1), 'n': len(diffs), 'perPaper': round(per_paper)})

out = {'models': models, 'pooled': pooled, 'conditions': CONDS,
       'pooledOriented': {c: dict(zip(('v', 'lo', 'hi'), [round(x, 1) for x in wilson(*pooled_or[c])]),
                                  k=pooled_or[c][0], n=pooled_or[c][1]) for c in CONDS}}

if '--check' in sys.argv:
    # The scores here must match each run's own summary; a disagreement means the repeats were
    # combined wrongly, which is otherwise invisible.
    bad = []
    for (run, label), m in zip(RUNS, models):
        with open(os.path.join(BENCH, 'results', f'{run}.json')) as fh:
            ref = json.load(fh)['conditions']
        for c in CONDS:
            if abs(ref[c]['score'] - m['score'][c]['v']) > 0.15:
                bad.append(f'{label} {c}: {m["score"][c]["v"]} here, {ref[c]["score"]} in results/{run}.json')
    print('\n'.join(bad) if bad else 'scores agree with every run summary', file=sys.stderr)
    sys.exit(1 if bad else 0)

print(json.dumps(out))
