# Supporting Information

The scripts that turn a set of benchmark runs into the four Word documents the paper
carries as Supporting Information. They read the run records in `../out/<run>/` and the
summaries in `../results/`, and write nothing back to either.

| | |
|---|---|
| **S1, the marking criteria** | How an answer was read and matched, what each question type is worth, and the partial credit on mechanisms, disconnections and routes. Every count in it is read from the question set. |
| **S2, the question set** | Every question as drawn, as SMILES and as a systematic name, with its reference answer and marks. |
| **S3, the answer book** | One landscape page per question: the question as the chemist drew it, the reference answer, and a grid of every model's answer on every channel with the marks from each repeat. |
| **S4, the results** | Figures S1–S4 and Tables S4–S12: the paired channel differences, marks by model, orientation agreement, performance by question type, the precision of the estimates, reproducibility, resource use, and which HexSketch tools each model called on each question type. |

## Making them

Run from the repository root, naming the runs to include, cheapest-looking first — the
order given is the order the models appear in every figure and table:

```sh
python3 tools/llm-bench/si/plotdata.py > /tmp/chartdata.json
python3 tools/llm-bench/si/plotdata.py --local > /tmp/localdata.json   # the laptop tier, S4.11
node --experimental-strip-types tools/llm-bench/si/repro.mjs <run> [<run> ...] > /tmp/repro.json
python3 tools/llm-bench/si/mkcharts.py          # the HTML report the figures are rendered from
node tools/llm-bench/si/mkfigs.cjs              # each figure to PNG at 3x
node --experimental-strip-types tools/llm-bench/si/tooluse.mjs > tooluse.json
node tools/llm-bench/si/mks1docx.cjs            # SI-S1-marking-criteria.docx
node tools/llm-bench/si/mkdocx.cjs              # SI-S4-benchmark-results.docx
node --experimental-strip-types tools/llm-bench/si/mkpdf.mjs <run> [<run> ...]
node tools/llm-bench/si/mkanswers.cjs           # SI-S3-model-responses.docx
node tools/llm-bench/si/mkqdocx.cjs             # SI-S2-question-set.docx
```

Each script writes to the scratchpad directory named at the top of it; change that one
constant to put the documents somewhere else.

## Things that will bite you

**Line spacing eats figures.** A line height on the document's default paragraph style
applies to the paragraphs that hold the images as well, and an inline image is then
clipped to the line box: a 2 in figure renders as a 0.2 in strip. Body paragraphs set
their own spacing instead.

**Captions must read from the data.** The bootstrap reseeds on every run, so a caption
with its interval typed in will disagree with the figure beside it in the last digit.
Every statistic quoted in a caption is substituted from the same object that draws the
plot.

**Check the Word file by rendering it.** `soffice --convert-to pdf` then `pdftoppm`, and
look at the pages. Both faults above were invisible in the XML and obvious on the page.

**Sentences do not belong in a grid cell.** Four channels across a landscape page leave a cell
about 60 mm wide. A hazard warning set in one made the question block tall enough that fitting it
on the page shrank the type past reading. Prose goes below the figure as Word text, where it is
full length, selectable and searchable; the cell keeps a marker.

**Table numbers run across the documents, not within them.** S1 holds Table S1, S2 Table S2,
S3 Table S3, and S4 Tables S4 to S12. Numbering each document from S1 put two different tables
under the same number, which only showed up when all four were read together.

**The palette is validated, not chosen by eye.** Four categorical hues, warm and cool
alternating so that adjacent bars separate, checked against the colour-vision and
contrast criteria in both light and dark renderings. The two HexSketch channels are
deliberately not adjacent hues: they are the pair a reader most needs to tell apart.
