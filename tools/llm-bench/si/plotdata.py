"""Scores and proportions with intervals, for the plots.

The interval on a score is a bootstrap over the 69 questions: resample the paper with replacement
2000 times and take the middle 95% of the totals. It answers "how much of this score is the luck of
which questions we chose", which is the uncertainty the chart should show, and it is the only one a
single repeat can support. The interval on a proportion is Wilson at 95%.

What it does NOT include is repeat-to-repeat variance: the same model asked the same questions
again scores differently, measured at a 14-mark span over three repeats of Haiku. That is reported
separately rather than folded in, because one repeat cannot estimate it.
"""
import json, random, math, collections
random.seed(7)
RUNS = [('v2-gemini-3-1-flash-lite','gemini-3.1-flash-lite'), ('v2-glm-5-3-flash','glm-5.3-flash'),
        ('v2-deepseek-v4-1-flash','deepseek-v4.1-flash'), ('v2-gpt-6-luna','gpt-6-luna'),
        ('v2-claude-haiku-5-5','haiku-5.5')]
CONDS = ['name','smiles','smiles-tools','hexsketch']

def wilson(k, n, z=1.96):
    if n == 0: return (0.0, 0.0, 0.0)
    p = k/n; d = 1 + z*z/n
    c = (p + z*z/(2*n))/d
    h = z*math.sqrt(p*(1-p)/n + z*z/(4*n*n))/d
    return (100*p, 100*max(0, c-h), 100*min(1, c+h))

out = {'models': [], 'conditions': CONDS}
for run, label in RUNS:
    recs = [json.loads(l) for l in open(f'out/{run}/records.jsonl')]
    per = collections.defaultdict(dict)            # question -> condition -> marks
    prop = collections.defaultdict(lambda: collections.defaultdict(lambda: [0, 0]))
    cost, secs = collections.defaultdict(list), collections.defaultdict(list)
    for r in recs:
        if r.get('error'): continue
        per[r['id']][r['condition']] = r.get('marks') or 0
        cost[r['condition']].append(r['cost']); secs[r['condition']].append(r['ms']/1000)
        for m in ('oriented','consistent','correct'):
            v = r.get(m)
            if v is None: continue
            prop[r['condition']][m][1] += 1
            if v: prop[r['condition']][m][0] += 1
    qs = list(per)
    entry = {'model': label, 'questions': len(qs), 'score': {}, 'oriented': {}, 'consistent': {}, 'cost': {}, 'seconds': {}}
    for c in CONDS:
        obs = sum(per[q].get(c, 0) for q in qs)
        draws = sorted(sum(per[random.choice(qs)].get(c, 0) for _ in qs) for _ in range(2000))
        entry['score'][c] = {'v': obs, 'lo': draws[49], 'hi': draws[1949]}
        for m in ('oriented','consistent'):
            k, n = prop[c][m]; p, lo, hi = wilson(k, n)
            entry[m][c] = {'v': round(p,1), 'lo': round(lo,1), 'hi': round(hi,1), 'n': n}
        entry['cost'][c] = round(sum(cost[c])/len(cost[c]), 5)
        entry['seconds'][c] = round(sorted(secs[c])[len(secs[c])//2], 1)
    out['models'].append(entry)
print(json.dumps(out))
