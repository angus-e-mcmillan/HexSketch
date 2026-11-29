import json
D = json.load(open('/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad/chartdata.json'))
C = ['name','smiles','smiles-tools','hexsketch']
NAME = {'name':'Names','smiles':'SMILES','smiles-tools':'SMILES + HexSketch tools','hexsketch':'HexSketch drawing + tools'}
SHORT = {'name':'Names','smiles':'SMILES','smiles-tools':'+ HexSketch tools','hexsketch':'HexSketch drawing'}
SLOT = {c: i+1 for i, c in enumerate(C)}      # by screen order, so adjacent pairs stay the validated ones
esc = lambda s: str(s).replace('&','&amp;').replace('<','&lt;').replace('>','&gt;')

def grouped(rows, maxv, unit, cid, label):
    rowh, barh, gap, pad_l, pad_r, pad_t = 118, 19, 5, 150, 60, 26
    w, h = 780, pad_t + rowh*len(rows) + 46
    x0, x1 = pad_l, w - pad_r
    sx = lambda v: x0 + (v/maxv)*(x1-x0)
    p = [f'<svg viewBox="0 0 {w} {h}" role="img" aria-labelledby="{cid}-t" class="chart">', f'<title id="{cid}-t">{esc(label)}</title>']
    step = 50 if unit == 'marks' else 25
    v = 0
    while v <= maxv:
        gx = sx(v)
        p.append(f'<line x1="{gx:.1f}" y1="{pad_t-8}" x2="{gx:.1f}" y2="{h-30}" class="grid"/>')
        p.append(f'<text x="{gx:.1f}" y="{h-14}" class="tick" text-anchor="middle">{v}{"%" if unit=="pct" else ""}</text>')
        v += step
    p.append(f'<text x="{(x0+x1)/2:.1f}" y="{h-1}" class="axis" text-anchor="middle">'
             + ('Marks (of 285)' if unit == 'marks' else 'Answers oriented as the question (%)') + '</text>')
    for i, m in enumerate(rows):
        gy = pad_t + i*rowh
        p.append(f'<text x="{x0-12}" y="{gy+rowh/2-4}" class="rowlab" text-anchor="end">{esc(m["model"])}</text>')
        for j, c in enumerate(C):
            d = m['vals'][c]; y = gy + j*(barh+gap)
            bw = max(1.5, sx(d['v'])-x0); lo, hi, cy = sx(d['lo']), sx(d['hi']), y+barh/2
            p.append(f'<g class="bar" tabindex="0" aria-label="{esc(m["model"])}, {esc(NAME[c])}: {d["v"]} {unit}, 95% interval {d["lo"]} to {d["hi"]}">')
            p.append(f'<rect x="{x0}" y="{y}" width="{bw:.1f}" height="{barh}" rx="4" fill="var(--s{SLOT[c]})"/>')
            p.append(f'<line x1="{lo:.1f}" y1="{cy}" x2="{hi:.1f}" y2="{cy}" class="whisk"/>'
                     f'<line x1="{lo:.1f}" y1="{cy-4}" x2="{lo:.1f}" y2="{cy+4}" class="whisk"/>'
                     f'<line x1="{hi:.1f}" y1="{cy-4}" x2="{hi:.1f}" y2="{cy+4}" class="whisk"/>')
            p.append(f'<text x="{max(hi, sx(d["v"]))+8:.1f}" y="{cy+4}" class="val">{d["v"]:.0f}{"%" if unit=="pct" else ""}</text>')
            p.append('<title>' + esc(f'{m["model"]} · {NAME[c]}: {d["v"]}{"%" if unit=="pct" else " marks"} (95% CI {d["lo"]}–{d["hi"]})') + '</title></g>')
    p.append('</svg>')
    return '\n'.join(p)

PL = {'hexsketch|smiles': ('HexSketch drawing \u2212 SMILES', 4), 'smiles-tools|smiles': ('HexSketch tools \u2212 SMILES', 3),
      'hexsketch|smiles-tools': ('HexSketch drawing \u2212 HexSketch tools', 4), 'name|smiles': ('Names \u2212 SMILES', 1)}
order = ['hexsketch|smiles','smiles-tools|smiles','hexsketch|smiles-tools','name|smiles']
by = {f"{x['a']}|{x['b']}": x for x in D['pooled']}
# Laid out as a forest plot: labels left, the scale in the middle, the estimate and its interval in a
# column on the right, so no number is ever placed over a bar or against a neighbouring label.
pw, ph, pl, pr = 820, 236, 250, 168
px0, px1 = pl, pw-pr
lo_all = min(x['lo'] for x in D['pooled'])-6; hi_all = max(x['hi'] for x in D['pooled'])+6
sx = lambda v: px0 + (v-lo_all)/(hi_all-lo_all)*(px1-px0)
pp = [f'<svg viewBox="0 0 {pw} {ph}" role="img" aria-labelledby="pooled-t" class="chart">','<title id="pooled-t">Paired differences between input channels</title>']
pp.append(f'<text x="{px1+10}" y="24" class="colhead">Difference (95% CI)</text>')
for v in range(-80, 81, 20):
    if lo_all <= v <= hi_all:
        gx = sx(v)
        pp.append(f'<line x1="{gx:.1f}" y1="32" x2="{gx:.1f}" y2="{ph-40}" class="{"zero" if v==0 else "grid"}"/>')
        pp.append(f'<text x="{gx:.1f}" y="{ph-26}" class="tick" text-anchor="middle">{v:+d}</text>')
for i, k in enumerate(order):
    d = by[k]; lab, slot = PL[k]; y = 50 + i*38
    sig = d['lo'] > 0 or d['hi'] < 0
    a, b = sx(min(0, d['v'])), sx(max(0, d['v'])); lo, hi = sx(d['lo']), sx(d['hi'])
    pp.append(f'<text x="{px0-14}" y="{y+4}" class="rowlab" text-anchor="end">{esc(lab)}</text>')
    pp.append(f'<g class="bar" tabindex="0" aria-label="{esc(lab)}: {d["v"]} marks, 95% interval {d["lo"]} to {d["hi"]}, {"excludes" if sig else "includes"} zero">')
    pp.append(f'<rect x="{a:.1f}" y="{y-7}" width="{max(1.5,b-a):.1f}" height="14" fill="var(--s{slot})" opacity="{1 if sig else 0.4}"/>')
    pp.append(f'<line x1="{lo:.1f}" y1="{y}" x2="{hi:.1f}" y2="{y}" class="whisk"/>'
              f'<line x1="{lo:.1f}" y1="{y-4}" x2="{lo:.1f}" y2="{y+4}" class="whisk"/>'
              f'<line x1="{hi:.1f}" y1="{y-4}" x2="{hi:.1f}" y2="{y+4}" class="whisk"/>')
    pp.append(f'<text x="{px1+10}" y="{y+4}" class="est">{d["v"]:+.1f} ({d["lo"]:+.1f}, {d["hi"]:+.1f}){"*" if sig else ""}</text>')
    pp.append('<title>' + esc(f'{lab}: {d["v"]:+.1f} marks (95% CI {d["lo"]:+.1f} to {d["hi"]:+.1f}); {"interval excludes zero" if sig else "interval includes zero"}') + '</title></g>')
pp.append(f'<text x="{(px0+px1)/2:.1f}" y="{ph-8}" class="axis" text-anchor="middle">Difference in marks per 69-question paper</text>')
pp.append('</svg>')
pooled_svg = '\n'.join(pp)
legend = '<div class="legend">' + ''.join(f'<span class="key"><i style="background:var(--s{SLOT[c]})"></i>{esc(NAME[c])}</span>' for c in C) + '</div>'
rows_s = [{'model': m['model'], 'vals': m['score']} for m in D['models']]
rows_o = [{'model': m['model'], 'vals': m['oriented']} for m in D['models']]
tbl = ['<table><thead><tr><th>Model</th>' + ''.join(f'<th>{esc(SHORT[c])}</th>' for c in C) + '</tr></thead><tbody>']
for m in D['models']:
    tbl.append(f'<tr><th>{esc(m["model"])}</th>' + ''.join(
        f'<td>{m["score"][c]["v"]:.0f} <small>[{m["score"][c]["lo"]:.0f}–{m["score"][c]["hi"]:.0f}]</small><br>'
        f'<small>{m["oriented"][c]["v"]:.0f}% oriented · ${m["cost"][c]:.4f} · {m["seconds"][c]:.0f}s</small></td>' for c in C) + '</tr>')
tbl = '\n'.join(tbl) + '</tbody></table>'
po = D['pooledOriented']
html = open('/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad/charts/template.html').read()
fmt = lambda k: (lambda d: f"{d['v']:+.1f} (95% CI {d['lo']:+.1f} to {d['hi']:+.1f})")(by[k])
html = (html.replace('@@NPAIRS@@', str(by['hexsketch|smiles']['n']))
            .replace('@@D_HX_SM@@', fmt('hexsketch|smiles')).replace('@@D_TL_SM@@', fmt('smiles-tools|smiles'))
            .replace('@@D_HX_TL@@', fmt('hexsketch|smiles-tools')).replace('@@D_NM_SM@@', fmt('name|smiles'))
            .replace('@@POOLED@@', pooled_svg).replace('@@SCORE@@', grouped(rows_s, 285, 'marks', 'score', 'Marks out of 285 by model and channel'))
            .replace('@@ORIENT@@', grouped(rows_o, 100, 'pct', 'orient', 'Share of answers oriented like the question'))
            .replace('@@LEGEND1@@', legend).replace('@@LEGEND2@@', legend).replace('@@LEGEND3@@', legend).replace('@@TABLE@@', tbl)
            .replace('@@OR_SMILES@@', f"{po['smiles']['v']}% [{po['smiles']['lo']}–{po['smiles']['hi']}]")
            .replace('@@OR_TOOLS@@', f"{po['smiles-tools']['v']}% [{po['smiles-tools']['lo']}–{po['smiles-tools']['hi']}]")
            .replace('@@OR_HEX@@', f"{po['hexsketch']['v']}% [{po['hexsketch']['lo']}–{po['hexsketch']['hi']}]"))
open('/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad/charts/index.html','w').write(html)
print('wrote', len(html)//1024, 'KB')
