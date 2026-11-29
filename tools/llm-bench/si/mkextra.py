import json
B = json.load(open('/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad/bytype.json'))
C = ['name','smiles','smiles-tools','hexsketch']
NAME = {'name':'Names','smiles':'SMILES','smiles-tools':'SMILES + HexSketch tools','hexsketch':'HexSketch drawing + tools'}
SHORT = {'name':'Names','smiles':'SMILES','smiles-tools':'+ tools','hexsketch':'Drawing'}
SLOT = {c: i+1 for i, c in enumerate(C)}
MODELS = B['models']
esc = lambda s: str(s).replace('&','&amp;').replace('<','&lt;').replace('>','&gt;')

def panel(t):
    """One question type: a row per model, a bar per channel, as a share of that type's marks."""
    barh, gap, grow, padl, padt = 7, 2, 42, 104, 30
    w, h = 400, padt + grow*len(MODELS) + 24
    x0, x1 = padl, w-30
    sx = lambda v: x0 + (v/100)*(x1-x0)
    p = [f'<svg viewBox="0 0 {w} {h}" class="panel" role="img" aria-label="{esc(t["type"])}: share of its {t["outOf"]} marks by model and channel">']
    p.append(f'<text x="0" y="13" class="ptitle">{esc(t["type"])}</text>'
             f'<text x="{w}" y="13" class="pmeta" text-anchor="end">{t["n"]} q · {t["outOf"]} marks</text>')
    for v in (0, 50, 100):
        gx = sx(v)
        p.append(f'<line x1="{gx:.1f}" y1="{padt-6}" x2="{gx:.1f}" y2="{h-20}" class="grid"/>')
        p.append(f'<text x="{gx:.1f}" y="{h-7}" class="tick" text-anchor="middle">{v}%</text>')
    for i, m in enumerate(MODELS):
        gy = padt + i*grow
        p.append(f'<text x="{x0-8}" y="{gy+13}" class="plab" text-anchor="end">{esc(m.replace("-flash-lite","").replace("-flash","").replace("-5.5",""))}</text>')
        for j, c in enumerate(C):
            v = t['models'][m][c]; y = gy + j*(barh+gap)
            p.append(f'<g tabindex="0" class="bar" aria-label="{esc(m)}, {esc(NAME[c])}, {esc(t["type"])}: {v}% of marks">'
                     f'<rect x="{x0}" y="{y}" width="{max(1,sx(v)-x0):.1f}" height="{barh}" rx="2" fill="var(--s{SLOT[c]})"/>'
                     f'<title>{esc(f"{m} · {NAME[c]} · {t[chr(39)+chr(39)] if False else t["type"]}: {v}% of {t["outOf"]} marks")}</title></g>')
    p.append('</svg>')
    return '<div class="pwrap">' + '\n'.join(p) + '</div>'

panels = '<div class="panels">' + '\n'.join(panel(t) for t in B['types']) + '</div>'

# ---- diagnostics table ----
ROWS = [('thinking tokens / q','thinking','{:,}'), ('output tokens / q','output','{:,}'),
        ('input tokens / q','input','{:,}'), ('  of which cached','cached','{:,}'),
        ('tool calls / q','tools','{:.2f}'), ('rounds / q','rounds','{:.2f}'),
        ('median time','median_s','{} s'), ('cost / question','cost','${:.5f}'),
        ('cost, all 69','total','${:.2f}'), ('runs that failed','failed','{}'),
        ('cut off, no answer','cutOff','{}'), ('no ANSWER line','noAnswer','{}'),
        ('refused','refused','{}'), ('invalid structures','invalid','{}'),
        ('right compound, wrong stereochemistry','stereo','{}')]
def diag():
    out = ['<table class="diag"><thead><tr><th>Model</th><th>Measure</th>' + ''.join(f'<th>{esc(SHORT[c])}</th>' for c in C) + '</tr></thead><tbody>']
    for d in B['diag']:
        for i, (lab, key, fmt) in enumerate(ROWS):
            first = f'<th rowspan="{len(ROWS)}" class="mcell">{esc(d["model"])}</th>' if i == 0 else ''
            cells = ''
            for c in C:
                v = d['conds'][c][key]
                try: s = fmt.format(v)
                except Exception: s = str(v)
                zero = ' class="zero-v"' if key in ('failed','cutOff','noAnswer','refused','invalid','stereo') and v == 0 else ''
                cells += f'<td{zero}>{esc(s)}</td>'
            out.append(f'<tr{" class=rule" if i==0 else ""}>{first}<td class="mlab">{esc(lab)}</td>{cells}</tr>')
    return '\n'.join(out) + '</tbody></table>'

open('/tmp/claude-0/-home-user-HexSketch/8f7eec16-e04b-5878-af4c-a9f4c490a6ec/scratchpad/extra.html','w').write(panels + '\n@@SPLIT@@\n' + diag())
print('panels + diagnostics built')
