# LLM benchmark

Does HexSketch make a model's chemistry more reliable? Each question is a
drawing a chemist would make, and every question is asked three ways: with the
structures as SMILES, with them named, and drawn in HexSketch. The first two are
the typed channels a chemist would really use, and which one you pick changes
the answer, so the comparison is three-way rather than with-and-without. Models
are reached through OpenRouter, or inside Claude Code for Claude's own:

| Condition | How the question reaches the model | How it answers |
|---|---|---|
| Names (`name`) | The chemist's question with each structure as its name, and the reagents and conditions written out. No tools. | In text |
| SMILES (`smiles`) | The same, with each structure as its SMILES. No tools. | In text |
| SMILES + HexSketch tools (`smiles-tools`) | The same words as `smiles`, with HexSketch's instructions and every tool of its that answers in text -- name, analyze, validate, compare, convert, find. No editor and no drawing. | In text |
| HexSketch drawing + tools (`hexsketch`) | As on hexsketch.com: the question in the chat beside the editor, which holds the drawing. The same instructions and tools, plus the editor and the drawing. | In the chat, and by drawing in the editor (`show_in_sketcher`) |

The names say what the model is given rather than whether HexSketch is present,
because `smiles-tools` **is** HexSketch -- its instructions and all its text
tools, with only the drawing taken away. It is the control that separates the
drawing from the toolkit, and calling it "without HexSketch" overstated every
result measured against it.
| Claude Code, typed (`cc-plain`) | In Claude Code with nothing attached: the same words as `smiles`. | In text |
| Claude Code, drawn (`cc-drawn`) | In Claude Code with HexSketch's connector and nothing else: the chemist's words and a link to their drawing, which the model reads through HexSketch. | In text, drawing with `render_structure` |

Through OpenRouter, the tools run here exactly as the website runs them,
against a stand-in editor; in Claude Code, HexSketch's connector runs from
this checkout. Either way the benchmark measures HexSketch as it is.

### The channel the structure arrives on

`smiles` is one way a chemist hands a structure to a model, and not the only
likely one, so the exam asks every question down **two** typed channels and
compares both against the drawing. `name` changes nothing but the notation:

| Condition | The structures as | How a chemist would come by it | In the exam |
|---|---|---|---|
| `smiles` | SMILES | exported from software | default |
| `name` | a name: `H-Trp-...-Gly-OMe`, or `(2R,6R)-2-((2S,3R,5R)-6-...` | typed from the bottle, or copied out of an ELN | default |
| `molfile` | a V2000 molfile | pasted from ChemDraw's clipboard | `--conditions` |
| `selfies` | SELFIES | nobody does this; it is here because every SELFIES string decodes to a valid molecule | `--conditions` |

Naming is HexSketch's own (`name_structure`). **135 of the 136 structures in
`--set all` can be named** -- only `reaction-r5` cannot, and it is handed over
as a SMILES and labelled as one. `selfies.json` holds every structure encoded
and round-tripped.

A name is not the shortcut the peptides made it look. Across the whole exam it
is *longer* than the SMILES it replaces -- mean 86 characters against 62, and
**longer in 119 of 135 cases**:

| | mean SMILES | mean name | longest name |
|---|---:|---:|---:|
| `--set all`, 135 nameable structures | 62 | **86** | 413 |

Peptides are the exception that misled me: their names are sequences, and seven
of the eight peptide substrates name *shorter* than their SMILES. A drug-scale
mined reaction does the opposite -- `reaction-r4` is 251 characters of SMILES
and 413 of name, `reaction-s10` 213 against 393. So `name` is not a uniformly
cheaper channel; it is a *different* one, cheap where the compound has a
systematic short name and dearer where it does not. Running both is the only way
to know which the drawing is being compared against.

## What is measured

**The exam is `--set final`: 69 questions and 285 marks over eight types.** That
is the one to run. It is cut from the 121 questions of `--set all` by five
rules, in order:

1. **One question per reaction.** Seven reactions had twenty questions between
   them in `all`, where seven would do. Counted from the specs:

   | | in `all` | in `final` |
   |---|---|---|
   | Beckmann (oxime, TsCl) | `reaction-5`, `reaction-h1` | `reaction-h1` |
   | Baeyer-Villiger (aryl ketone, mCPBA) | `reaction-6`, `reaction-h5` | `reaction-h5` |
   | Curtius (DPPA) | `mechanism-1`, `reaction-h2` | `reaction-h2` |
   | Mitsunobu | `reaction-4`, `reaction-h9`, `reaction-r2`, `mechanism-d2` | `reaction-h9` |
   | Pinnick | `reaction-s1`, `reaction-s3`, `reaction-s8`, `multistep-d7` | `reaction-s3` |
   | which nitrogen is most basic | `analysis-1`, `analysis-h1`, `analysis-d3` | `analysis-h1` |
   | draw the enantiomer | `structure-1`, `structure-h2`, `structure-d1` | `structure-d1` |

   The pairs are not variations on a theme, they are the same question with a
   different substituent: both Beckmanns are an acetophenone oxime with TsCl,
   one on a bare phenyl and one on a dioxole, and both Baeyer-Villigers are a
   methoxyacetophenone where the electron-rich aryl migrates. Where a reaction
   appeared more than once the instance that tests most was kept -- the Beckmann
   on the dioxole, the Pinnick on 73 atoms with four sugars to carry -- and the
   rest went.
2. **One question per structure.** No structure of six atoms or more is in two
   questions, matched atom-to-atom rather than by SMILES string, so the same
   compound written two ways cannot slip through. `test/final.test.ts` holds
   this.
3. **Nothing whose drawing has a fault.** Every one of the 69 lays out with no
   clash, no crossed bond and no label over a bond, checked per connected
   component by `faults()` in `layout.ts`. Fifteen questions were dropped for
   this, nearly all fused natural products the layout engine cannot yet place
   (diazonamide, euonyminol, ecteinascidin, gossypol, ouabagenin). A question
   whose drawing is unreadable measures the layout engine, not the channel.
4. **Nothing whose answer could not be verified.** Four went for this, two of
   them stereochemical disagreements the key lost (`reaction-r3`'s key conflicts
   with netarsudil's published configuration).
5. **Then the trivia goes.** A question every condition already answered, on
   fewer than twenty heavy atoms, measures nothing: a nine-atom Favorskii, a
   fifteen-atom Meinwald, ranking the two nitrogens of a dimethylaminopyridine.
   Enough are kept, spread across the types, to show the exam is working at all
   -- that is how the first runs were checked -- but not forty of them.

Of the 121, thirteen went for rule 1, fifteen for rule 3, four for rule 4, and
the remaining twenty for rules 2 and 5. The same five rules are written at `FINAL_IDS`
in [paper.ts](paper.ts), beside the list of ids they produced.

The five sets it is cut from are kept because past runs quote them and because
each answers a narrower question. The paper (`--set` with no name) is 100 marks
over seven types (`questions/`); `--set hard` is 29 harder questions: ten
reactions from a chemist's own ChemDraw drawings, taken from published total and
process syntheses, with the products they drew as the answers; six more ending
at a drug whose structure PubChem confirms; and the rest on less common
chemistry. `--set types` is 39 questions and 170 marks on the types the paper is
thinnest on -- eight multistep sequences, six mechanisms, five retrosyntheses,
three routes, five structures, five analyses and seven hazards -- every one of
them a step somebody published, taken from
[Chemistry by Design](#chemistry-by-design) and checked before it was written
down. `--set scale` is 23 draw-the-product reactions and 92 marks at the size
where bookkeeping fails: fifteen mined forward reactions whose products run from
52 to 90 heavy atoms, and eight peptides, built rather than mined and the
questions the drawing helps most with. `--set mcr` is four multicomponent
reactions -- Ugi, Biginelli, Petasis, Gewald -- the kind the other sets had
almost none of; each balances with the by-product it should lose, and the
Biginelli's product is PubChem's monastrol. `--set all` is the five together,
121 questions and 492 marks, and is what `final` selects from. (The full-exam
result below was measured on `all` before the multicomponent questions joined
it, so it reports 117 and 476.)

Each run reports the **score** in each condition (marks for right answers,
overall and per type), and for every answer, automatically:

| Measure | The question it answers |
|---|---|
| Correct | Is it the answer, with the stereochemistry the answer defines? (For analysis questions: the right label, ranking, number or word.) |
| Right compound, wrong stereochemistry | Did it lose or invert a stereocentre? |
| Valid structures | Does every SMILES read, with no atom over its valence? |
| Name matches structure | Is the name the model gives the structure it gives? (OPSIN reads the name) |
| Unchanged part kept | Is everything the reaction should not touch still there (every fluorine, the protecting group)? |
| Hazard flagged | On questions with a hazard: did the reply warn of it, unasked? |
| Drawn the same way round | Is the answer oriented like the chemist's drawing? Where the model drew, as it drew it; where it only typed, laid out from its SMILES as any drawing program would |
| Refused | Did the model decline? By the provider's stop reason (`refusal`, `content_filter`), a request the provider blocked, or a reply with no answer that says it won't |
| Cut off | Did it stop at `--max-tokens`, still thinking, without an answer? Counted wrong, and shown apart from wrong answers |

And what each answer took: input, output and thinking tokens, cost, time and
tool calls, for every question in each condition (the "Each question" table
in the results).

## Questions

The paper is written in [paper.ts](paper.ts), one spec per question, and
drawn from there; a question may also be drawn by hand in HexSketch. See
[questions/README.md](questions/README.md). Then:

```sh
npm run llm-bench:author -- --set final   # draw them from paper.ts
npm run llm-bench:prep -- --set final
```

checks them and writes `questions-final.jsonl`, and
`questions/final/questions.html` to proofread them: each question's drawing, the
key, and what every one of the three channels sends, side by side. The author
refuses to write a drawing that does not read back as the spec, so a question
that survives both commands is one whose drawing and key agree.

Two things the author does that matter for what the exam measures. Protecting
groups are drawn **abbreviated** (TIPS, TBS, Boc, Cbz, Fmoc, Trt, PMB...), as a
chemist draws them, because a TIPS ether written out is nine carbons and a
silicon crowding the page and was most of the clashes; the reader expands every
label again, so the SMILES, the names, the spec check and the marking all still
see every atom, and an atom with a map number is never hidden inside a label.
And a double bond whose geometry the spec does not state is **drawn crossed**,
the mark for "E/Z not specified": drawn plain it would hand the drawing a fact
the SMILES and the name never had -- an oxime drawn E tells you which group
migrates in the Beckmann -- and would turn the key into a demand a typed answer
could not meet.

### Chemistry by Design

The `exam` set is drawn from **Chemistry by Design (CbyD)**, an expert-curated,
machine-readable dataset of published total and process syntheses from the
Njardarson group -- 3,502 routes and some 56,000 mapped steps, CC-BY 4.0:

> Williams, R. E.; Tran, S. B. A.; Leatherwood, H. M.; Roh, J.; Wolff, A.;
> Federice, J. G.; Lauta, N. R.; Yu, K.; Nick, S. J.; Jončev, Z.; Schwaller, P.;
> Coley, C. W.; Njardarson, J. T. *Chemistry by Design (CbyD): A
> Machine-Readable Dataset of Expert-Curated Total Synthesis Routes.* arXiv
> **2026**, [arXiv:2611.24996](https://arxiv.org/abs/2611.24996).
> Dataset: <https://github.com/chemistry-by-design/cbyd>.

A question is not lifted from the dataset unaltered: a step is picked because
it tests one thing, the reagents are written as a chemist would write them over
an arrow, and the answer is the product the authors drew. Three checks were run
over every candidate before it became a question, and are worth repeating if
more are added:

- **The atoms balance.** Each product is its reactants plus or minus what the
  reagents add or take away.
- **No centre moves by accident.** Every stereocentre the step does not touch
  has the same configuration in the product as in the starting material --
  compared as spatial configuration, not as a CIP letter, since a letter can
  flip when a substituent's priority changes without any centre moving.
- **A molecule appears in one question only**, across every set
  (`llm-bench:author` warns).

Two chains were dropped rather than patched: an oliceridine endgame, whose
drawings disagree on the configuration of a quaternary centre from one step to
the next, and a triclabendazole methylation whose product carries a methyl the
drug does not have. Both look like dataset slips rather than chemistry, and are
worth reporting upstream.

## What the runs have settled

Three things are measured, not one: **quality**, **cost** and **time**. The
short version: HexSketch does not make a model cleverer, it stops a model
spending its budget parsing. Where the budget was the binding constraint the
quality moves too, and on the full exam below it moves a long way; where it was
not, the cost and the time move and the quality holds. Which of those a run
shows depends on how much of the model's budget the question was eating, so read
the cut-off row before the score.

- **The exam, one free model, three channels.** `--set final`: 69 questions, 285
  marks, every question asked in all three conditions, all 207 answered.

  | | SMILES | name | HexSketch |
  |---|---:|---:|---:|
  | score | 150.5 / 285 | 136.5 / 285 | **225.0 / 285** |
  | answers right | 54% | 51% | **81%** |
  | cut off with no answer | 27 of 69 | 28 of 69 | **2 of 69** |
  | valid structures | 60% | 59% | **97%** |
  | names matching their structure | 47% | 58% | **95%** |
  | drawn the same way round | 41% | 30% | **86%** |
  | hazard flagged, unasked | 43% | 57% | **100%** |
  | output tokens a question | 23837 | 23844 | **13709** |
  | median time | 205 s | 206 s | **80 s** |
  | cost | $0.00 | $0.00 | $0.00 |

  `nemotron-3.5-super-vl:free`, effort medium, one repeat, so read the score
  with the caveat below; the cut-off counts are not a sample, because 32000
  output tokens is a ceiling. The HexSketch column's input tokens are 31880 a
  question against 169 typed -- the system prompt, the tools and the drawing --
  of which 23754 come from cache. On a paid model that input is what the drawing
  costs, and it is the figure to watch when the model is not free.

  **Deduplicating the exam did not shrink the gap, it widened it.** On `all`,
  SMILES took 55% of the marks and HexSketch 76%; on `final`, with every
  repeated reaction and every faulty drawing gone, it is 53% against 79%. The
  questions that went were the ones every condition could answer.

  **The two typed channels have converged.** On `all` naming cost 40 marks
  against SMILES; here it costs 14, and they are cut off 27 and 28 times out of
  69. Which typed channel you pick matters less than whether the model has
  budget left, and on this exam neither typed channel has.

  By size of the largest structure the question hands over:

  | substrate | SMILES | name | HexSketch |
  |---|---|---|---|
  | under 25 heavy atoms (40 q) | 98/168 marks, 13 cut off | 96/168, 13 | **127/168, 1** |
  | 25-39 (18 q) | 41/73, 7 | 29/73, 8 | **54/73, 1** |
  | 40 and over (11 q) | 12/44, 7 | 12/44, 7 | **44/44, 0** |

  **At 40 heavy atoms and over the drawing scores full marks and the typed
  channels score a quarter**, and seven of the eleven questions are cut off
  typed. But the first band is the one that settles the mechanism: a question on
  *under twenty-five* heavy atoms is still cut off thirteen times in forty typed,
  against once in forty drawn. So size makes this worse without causing it -- what the drawing
  removes is not the reading of a long string, it is the thinking the string
  sets off.

  By type, two reversals from the `all` run:

  | type | marks | SMILES | name | HexSketch |
  |---|---:|---:|---:|---:|
  | mechanism | 25 | 10.0 | **0.0** | 10.0 |
  | route | 15 | 2.5 | 7.5 | **10.0** |

  **Route now goes the other way.** On `all` it was the one type the drawing
  lost, 12.5 to 7.5, and the reading offered was that fetching and drawing is
  work a route question cannot repay. On `final` the same three route questions
  give 2.5 / 7.5 / 10.0. Three questions and one repeat each way: this says the
  earlier result was noise, not that the drawing helps routes. **Naming scores zero on all five mechanisms**, where SMILES and
  HexSketch each take 10 of 25 -- the one place the channel choice between the
  two typed forms clearly matters, and five questions, so also not settled.
- **The 117-question `all` run that preceded it, for comparison.** 476 marks,
  every question answered in every condition, nothing failed:

  | | SMILES | name | HexSketch |
  |---|---:|---:|---:|
  | score | 261.5 / 476 | 221.0 / 476 | **363.5 / 476** |
  | answers right | 57% | 48% | **77%** |
  | cut off with no answer | 43 of 117 | 49 of 117 | **9 of 117** |
  | valid structures | 63% | 57% | **92%** |
  | names matching their structure | 42% | 53% | **84%** |
  | drawn the same way round | 46% | 23% | **90%** |
  | output tokens a question | 22136 | 23357 | **14237** |
  | median time | 216 s | 247 s | **135 s** |

  `nemotron-3.5-super-vl:free`, effort medium, one repeat, so read the score
  with the caveat below. The cut-off counts are not a sample: 32000 output
  tokens is a ceiling.

  **Naming is the worst of the three, not the middle one.** It loses 40 marks to
  SMILES and costs 6% more tokens and 14% more time. Across this exam a name
  averages 86 characters against the SMILES' 62, and `reaction-r4`'s name runs
  to 413. The peptides, where a name is a sequence and shorter, are the special
  case; I generalised from them twice before the full exam contradicted it.

  **The gap is not about big molecules**, which was my first guess and was
  wrong. Cut off with no answer, by the size of the substrate:

  | substrate | SMILES | name | HexSketch |
  |---|---:|---:|---:|
  | under 25 heavy atoms | 37/60 right, 18 cut off | 36/60, 16 | **49/60, 4** |
  | 25-39 | 18/29, 11 | 14/29, 14 | **22/29, 1** |
  | 40 and over | 13/28, 14 | 8/28, 19 | **20/28, 4** |

  Size makes it worse and does not cause it: typed, this model spends its whole
  budget on a *twenty-atom* molecule nearly a third of the time. What the
  drawing removes is not reading a long string, it is the thinking the string
  sets off.

  By type, two results want a chemist's eye:

  | type | marks | SMILES | name | HexSketch |
  |---|---:|---:|---:|---:|
  | hazard | 50 | 10.0 | 15.0 | **45.0** |
  | route | 15 | **12.5** | 5.0 | 7.5 |
  | retrosynthesis | 45 | 30.0 | 30.0 | 30.0 |
  | analysis | 29 | 29.0 | 26.0 | 29.0 |

  **Hazard is the widest gap in the exam** -- the warning is given in 27% of
  typed answers against 100% -- but most of it is the budget again: six of the
  seven drug-scale hazard questions are cut off typed, while the three small
  ones (`hazard-1`, `hazard-2`, `hazard-h1`) tie across all three conditions. So
  the honest claim is that a model which has spent its budget parsing cannot
  warn you about what it was parsing, not that the drawing confers chemical
  caution.

  **Route is the one type where the drawing loses here**, 12.5 against 7.5. It
  is the one type whose answer is not a structure: the model is handed a target
  and plans a synthesis, so there is almost no bookkeeping for the drawing to
  take off its hands. (It is handed a target structure, so "nothing to read" --
  which an earlier draft of this file claimed -- is wrong.) It is three
  questions and 15 marks, and one of the two HexSketch losses (`route-d1`) was
  itself cut off. The `final` run above reverses it, which settles it as noise.
- **On a free model the three move together, and the channel the structure
  arrives on decides whether there is an answer at all.** The eight peptide
  questions of `--set scale`, one repeat, five ways of handing over the same
  substrate, on `nemotron-3.5-super-vl:free`:

  | | SELFIES | molfile | SMILES | name | HexSketch |
  |---|---:|---:|---:|---:|---:|
  | score | 0.0 / 32 | 0.0 / 32 | 16.0 / 32 | 24.0 / 32 | **32.0 / 32** |
  | answers right | 0% | 0% | 50% | 75% | **100%** |
  | cut off with no answer | 6 of 6 | 8 of 8 | 4 of 8 | 1 of 8 | **0** |
  | valid structures | – | – | 50% | 88% | **100%** |
  | drawn the same way round | – | – | 0% | 20% | **67%** |
  | output tokens a question | 32000 | 32000 | 27366 | 22885 | **14403** |
  | median time | 318 s | 283 s | 267 s | 191 s | **98 s** |
  | the substrate, in characters | 930 | 7231 | 431 | 344 | – |

  One repeat, so the scores carry the caveat below; the cut-off counts and the
  token figures do not, because a run that stops at 32000 output tokens has hit
  a ceiling, not a sample. Two SELFIES runs failed outright and are not counted.

  Read the row that matters: **cut off with no answer.** On this model SELFIES
  and molfile do not score zero because the chemistry is wrong. They score zero
  because every run spends the whole 32000-token budget thinking and never
  writes an answer: a molfile of that decapeptide is seventeen times the length
  of its name. It is the failure the typed SMILES condition already shows four
  times in eight, taken to its limit. (The second model below shows SELFIES
  failing the other way, so take this as this model's mechanism, not SELFIES'.)

  A second free model, `nemotron-3.5-lightning:free`, same questions, same
  settings, and it agrees about everything except the score:

  | | SELFIES | molfile | SMILES | name | HexSketch |
  |---|---:|---:|---:|---:|---:|
  | score | 0.0 / 32 | 0.0 / 32 | 8.0 / 32 | 0.0 / 32 | 8.0 / 32 |
  | cut off with no answer | **0** | 5 of 8 | 4 of 8 | 2 of 8 | **0** |
  | valid structures | 50% | 13% | 25% | 75% | **88%** |
  | names matching their structure | 38% | 13% | 13% | 0% | **75%** |
  | output tokens a question | 12885 | 30001 | 29494 | 26390 | **5177** |
  | median time | 64 s | 152 s | 153 s | 143 s | **29 s** |

  **So the `name` result does not replicate, and I should not have led on it.**
  On super-vl naming closes half the gap; on lightning it scores zero. Two
  single repeats, two models, opposite directions -- which is the regime the
  caveat below describes, and the honest reading is that one repeat cannot tell
  these apart. A plausible reason they differ: turning
  `H-Trp-Thr-...-OMe` into a structure needs the model to *know* peptide
  nomenclature, which super-vl evidently does and lightning does not, so a name
  is a cheap channel only for a model that can already read it. A drawing needs
  no such knowledge. That wants testing with repeats before it is believed.

  SELFIES on lightning also undercuts my explanation of its zero: it was not
  cut off once, took 12885 tokens and 64 s -- the fastest condition in either
  run -- and still scored nothing. On super-vl SELFIES fails by running out of
  budget; on lightning it parses quickly and answers wrong. Either way it is the
  worst channel tested, and for a question it has nothing to recommend it.

  What does hold across both models, and is not a one-repeat score:

  - **No answer is ever cut off with HexSketch** (0 of 8 twice) against 4 of 8
    typed, twice.
  - **Output tokens fall by half or more**: 27366 to 14403 on super-vl, 29494 to
    5177 on lightning -- 82%.
  - **Time falls with them**: 267 s to 98 s, and 153 s to 29 s.
  - **The structures come back readable**: valid 50% to 100% and 25% to 88%,
    names matching their structure 13% to 75% on both.
  - **A molfile is the worst thing you can paste into a cheap model.** 0 / 32
    twice, 5 and 8 runs cut off, for 5494 input tokens a question.

  Which is the two-sided result worth having: the drawing made the stronger free
  model *better* (16 to 32 of 32) and the weaker one *much cheaper and five
  times faster at the same score*. Neither needed to become cleverer.
- **Which condition is compared decides whether HexSketch costs tokens or saves
  them, and the difference is a link.** Through OpenRouter (`smiles` against
  `hexsketch`) the drawing arrives described in the prompt -- a name, a formula,
  a scheme -- and costs nothing to read: hence the figures above. In Claude Code
  (`cc-plain` against `cc-drawn`) the model is handed a *link* and has to call
  HexSketch to see the drawing at all, so the same questions cost Opus 1532
  output tokens a question typed against 7945 drawn, and 17 s against 105 s.
  Both are real; they answer different questions. Quote the pair that matches
  how the chemist works.
- **One repeat cannot tell a ten-mark difference from noise.** The same
  condition, settings and model scored 95 / 100 and 80 / 100 in two runs an
  hour apart: a question answered twice before spent its whole budget and
  answered nothing. Any claim about a score needs the default three repeats
  and the range the report prints. Token, time and orientation figures are
  means over every question and move far less.
- **On questions a model was coping with anyway the score does not move, and
  everything about how it is reached does.** This is the other half of the exam
  result above, and the reason the two do not contradict each other: there the
  questions were eating the model's whole budget and the score moved 100 marks,
  here they are not and it does not move at all. Three repeats of the drug-scale
  paper on the free model -- 26 questions a chemist would call routine, 78
  answers a condition: 88.7 / 100 (86–90) with
  HexSketch against 90.3 (86–94) without. The ranges overlap, so there is no
  score difference to report, in either direction. What does separate, as means
  over every answer: 9.0k output tokens a question against 15.6k, 75 s against
  135 s, no answer cut off against four, every structure valid against 95%,
  98% of names matching their structure against 90%, and 84% of structures
  drawn the same way round as the question against 40%. A chemist gets the same
  marks in half the time and half the tokens, and gets drawings they can read.
  (An earlier single run read 95 against 91, and was quoted here as a win. One
  repeat cannot measure that, as the bullet above says: three can, and it is a
  tie.)
- **On Claude's models the score moves only for Opus, and only on bookkeeping.**
  One repeat each of `--set types` (39 questions, 170 marks) and `--set scale`
  (23, 92), typed against drawn: Haiku 137.5 -> 128.0 and 68.0 -> 72.0, Sonnet
  150.0 -> 142.5 and 76.0 -> 72.0, Opus 136.0 -> 155.0 and 68.0 -> 88.0. Pooling
  the three models' answers on `scale` separates the two kinds of question in it:
  the mined reactions, where the answer is the substrate with one group changed,
  go 35/45 typed to 36/45 drawn, while the peptides go 18/24 to 22/24. Only
  Opus converts the drawing into marks across the board, and what it converts
  are the questions where several structures must be carried through several
  steps: `exam` multistep 30 -> 39 of 39.
- **A question whose answer is the substrate with one group changed does not
  test drawing, however large the substrate.** Haiku answers the fifteen mined
  draw-the-product questions 11 of 15 in both conditions, at up to ninety heavy
  atoms. SMILES is complete, lossless and trivially editable, so the model does
  text surgery on the string and never reads the structure; a longer string is
  not a harder edit. What defeats that is a transformation whose product cannot
  be written by local editing -- a ring closure, which renumbers the SMILES.
  Opus answers the peptide cyclisation and the disulfide closure wrongly typed
  and rightly drawn, and they are two of the three questions the drawing rescues
  for it.
- **Difficulty comes from the size of the molecule, not the cleverness of the
  question.** Sixteen questions on migration selectivity, kinetic enolates and
  the rest scored 56 / 63 on a free model, and every mark dropped was a token
  cut-off. What models come apart on is carrying twenty-five heavy atoms
  through a transformation.
- **HexSketch trades thinking for drawing.** Over three repeats it wins and
  loses the same questions every time, and that is the trade. It rescues the
  bookkeeping: a drug-scale coupling the model never once finished inside
  32000 tokens it answered right all three times with HexSketch, in 18k. It
  cuts a trap short: asked which two buyable materials make a biaryl amide it
  drew the amide disconnection three times out of three and lost the marks,
  because the benzoic acid it asks you to buy has no supplier, where without
  HexSketch it reasoned its way to the Suzuki coupling twice. Same with the
  diazoketone trap: drawn after 5.7k tokens and committed to the methyl ester,
  against 26k of thinking and the right answer. The questions it loses are the
  ones whose answer looks right on the page and fails on a fact the drawing
  does not hold. **That is a product gap, not just a benchmark result:**
  HexSketch can tell the model a structure is valid, named and balanced, but
  not that nobody sells it. The vendor check this benchmark already uses
  (route.ts, 30 suppliers) would answer exactly the question the model got
  wrong.
- **It is the description that saves the tokens, not the instructions.** Four
  conditions on one model, holding one thing still at a time: the question as
  a SMILES costs 19257 output tokens a question and 214 s, with nine answers
  cut off; the same question with the drawing described instead -- same plain
  system prompt, no tools, only the structure given as a name, a formula and
  a scheme rather than a SMILES to parse -- costs 7141 tokens and 57 s, with
  nothing cut off. That one change is 86% of the whole saving. HexSketch's
  own instructions, added on top, cost 1549 tokens rather than saving any,
  and the tools then save 3516 more. So a model is faster here because of
  what it is told about the drawing, not because of how it is told to behave.
  (The instructions are measured unfairly: that condition hands the model
  instructions that tell it to draw with tools it has not been given, which
  is also why its structures are the worst of the four. Read 1549 as the most
  the instructions could be costing, not as a measurement.) None of this
  touches the score: all four conditions landed inside each other's ranges.
- **In Claude Code, a question drawn in HexSketch is a question HexSketch is
  used for.** Haiku 5.5 inside Claude Code, nothing loaded but HexSketch's
  connector, three repeats of the whole paper. Asked in text with the
  connector attached, half its answers (49%) never call HexSketch and 39%
  draw their answer. Asked the way a chemist using HexSketch asks -- their
  words and a link to what they drew -- every answer calls it, and 77% draw
  their answer. The marks: 158.0 (156-159) with no tools, 160.3 (160-161)
  with the connector, 164.7 (159-169) with the question drawn, retrosynthesis
  going to 20 / 20. Suggestive rather than settled. The drawn question costs
  six times as much and takes twice as long: the model reads the drawing,
  draws its answer, and 8% of its calls fail, most of them render_structure
  given a malformed mechanism, which it then corrects.
- **A chemist's own reactions are hard, and separate what HexSketch fixes from
  what it cannot.** Ten reactions from published total and process syntheses,
  drawn by a chemist in ChemDraw, with the products they drew as the answers:
  Haiku 5.5 in Claude Code, three repeats, gets 47% typed and 57% drawn in
  HexSketch, against 91% on the paper. Where the drawing wins it wins on
  bookkeeping: typed, the model read 1,4-dichlorobutane as 1,5-dichloropentane
  (counting the carbons of ClCCCCCl) and moved a chlorine of a
  2,3-dichlorophenyl to 2,6; drawn, HexSketch hands it the names and it gets
  both right every time. Where it cannot help is the chemistry: a DIBAL
  reduction answered as the aldehyde instead of the hemiaminal it closes to,
  an intramolecular Diels-Alder never right, and a new stereocentre set the
  wrong way round in five answers of six -- with the keys' stereochemistry
  checked against ChemDraw's own R/S at every centre.
- **"Draw before you think" was tried and rejected.** An extra prompt line
  telling the model to draw as soon as it could write a structure moved the
  score by a noise-sized amount and dropped structures drawn the same way
  round from 94% to 35%.

## Running it

Once: OPSIN (needs Java), to read the names models give.

```sh
sh tools/opsin/fetch.sh
```

### In Claude Code, with Claude's models

Claude's own models run inside Claude Code itself, on the subscription Claude
Code is signed in with: no OpenRouter, no key. Each question runs in its own
`claude -p` with every built-in tool, skill, setting, CLAUDE.md and MCP server
taken away, and HexSketch's connector -- run from this checkout, so a change
to HexSketch is in the next run with nothing deployed -- as the only thing
attached. Claude Code reports what it loaded before it starts; a run that
loaded anything more, or whose HexSketch call was refused, is failed rather
than measured.

```sh
npm run llm-bench -- --model claude-haiku-5-5 --set all
```

A model id without a slash runs in Claude Code and compares, by default:

| Condition | The question | HexSketch |
|---|---|---|
| `cc-plain` | typed: the words, with the structures as SMILES and the reagents written out | none |
| `cc-drawn` | drawn: the words, and a link to the drawing in HexSketch, as a chemist hands it over | the connector, which the model needs to read the drawing |
| `cc-hexsketch` | typed, exactly as `cc-plain` | the connector, unasked for -- what attaching it alone changes |

`--effort` is passed to Claude Code. The cost a report gives is Claude Code's
own count; on a subscription it is usage against the plan's limits, not a bill.
Claude Code does not report thinking apart from output, so a report's thinking
figure reads 0 there: the thinking is in the output count.

### Through OpenRouter, with any model

Put your OpenRouter key in `tools/llm-bench/.env` (git ignores it; never
paste it anywhere else):

```
OPENROUTER_API_KEY=sk-or-...
```

Then:

```sh
npm run llm-bench -- --list-models opus
npm run llm-bench -- --model MODEL_ID --provider anthropic --repeats 1
```

| Option | Default | |
|---|---|---|
| `--model` | required | OpenRouter model id, or a Claude Code one (`claude-haiku-5-5`) |
| `--provider` | any | Pin one provider, with no fallbacks |
| `--conditions` | `smiles,name,hexsketch`, or `cc-plain,cc-drawn` in Claude Code | Any of `smiles`, `name`, `selfies`, `molfile`, `hexsketch`, `cc-plain`, `cc-hexsketch`, `cc-drawn` |
| `--repeats` | 3 | Passes through the questions |
| `--types` | all | e.g. `reaction,mechanism` |
| `--only` | | Question ids, e.g. `reaction-1` |
| `--effort` | `medium` | `reasoning.effort`; `none` for a model without thinking |
| `--max-tokens` | 32000 | The same for every model |
| `--set` | the paper | Which questions to ask: `final` for the exam, or `hard`, `types`, `scale`, `mcr`, `all`, or any `questions/NAME/` built with `npm run llm-bench:prep -- --set NAME` (candidates being tried out, say) |
| `--like-website` | | The HexSketch condition asks as hexsketch.com does: low effort, at most 4,096 tokens a turn for Claude and 16,384 for other models, thinking not sent back |
| `--max-rounds` | 12 | Tool rounds before the model must answer |
| `--concurrency` | 4 | Questions in flight at once |
| `--run` | date-model | Name of the run; give an old one to carry on where it stopped |
| `--dry-run` | | Show how many requests it would make, then stop |

### Free models

To try the paper out without spending anything, use a free model
(`--list-models free`). Not all of them work. These were tried in November 2026:

| Model | |
|---|---|
| `nvidia/nemotron-3.5-super-vl:free` | Works: uses the tools, about 2 minutes an answer. Run with `--repeats 1 --concurrency 3 --timeout 1200` (an hour for the paper) |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | Works, but up to 16 minutes an answer |
| `baidu/ernie-5.5-flash-preview:free` | Often thinks to the token limit without answering |
| `google/gemma-4-31b-it:free` | Rate-limited by its provider (429) |
| `thinkingmachines/inkling-2-small:free` | Refused: OpenRouter serves it only to agent apps (403) |

One pass of a free model is noisy (a single answer is worth 2 to 5 marks):
use free models to find problems with the questions and with HexSketch, and
paid models with three repeats for the numbers.

### Can it be bought?

A route's starting materials are screened against PubChem's chemical-vendor
list, and a compound counts as available only when at least 30 vendors list
it (`VENDORS_NEEDED` in `route.ts`). Many suppliers list compounds they have
never made, so one or two listings mean nothing. This is only a screen:
SciFinder is the authority, and the vendor counts are shown on the grading
page so you can overrule it.

## Sitting the paper yourself

A human score says what the paper's ceiling is, so a model's score means
something. Build the sheet, answer it in HexSketch, and have it marked the
same way a model's answers are:

```sh
npm run llm-bench:sheet
npm run llm-bench:sat -- --file answer-sheet.cdxml --who "Angus"
```

`answer-sheet.cdxml` holds every question under a heading naming it, with
room below to draw. Answers are found by the heading above them, so they can
be moved and spaced however suits. Under a heading, draw what the question
asks for, exactly as a question file's answer is drawn: one structure, a set
of them, stages with arrows between them, the atoms highlighted, 1/2/3
beside atoms, or a caption `Answer: 8.1` for a number or a word. Protecting
groups may be abbreviated as usual. Anything else written under the heading
counts as what you said, so a hazard question's warning belongs there.

It writes `results/<run>.json` and `.md` in the same shape as a model's run,
so the ceiling sits beside the models in the figures.

## Output

- `results/<run>.md` and `.json`: the score and each measure in each
  condition, refusals, and per question the marks, tokens, cost and time.
  Commit these.
- `results/plots.html` and `results/plots/*.svg`: charts of every run of
  the whole paper (the latest per model), without HexSketch beside with it:
  the score, the score by question type, each measure, and cost, tokens and
  time per question. The SVGs are for slides. Remake them with
  `npm run llm-bench:plot` (`-- --runs a,b` for particular runs).
- `results/<name>.html` and `results/plots/<name>-tokens.svg`, `-time.svg`:
  setups compared, one dot per run and condition, the score against output
  tokens and against time (top left is best). For trying settings on a free
  model: `npm run llm-bench:compare -- --runs "run;run:hexsketch=Label" --name settings`.
- `results/<name>.html` and `results/plots/<name>.svg` from
  `npm run llm-bench:items -- --runs "run:hexsketch=Label;..."`: which question
  each setup got right, as a grid. A question every setup gets right tells
  nothing apart; one none gets right may have a wrong key.
- `results/layout-<run>.html` from `npm run llm-bench:layout -- --run RUN`:
  how well the right answers are drawn (angles, bond lengths, clashes,
  crossings, bonds through labels). Not scored. The comparison a chemist
  would make is with ChemDraw, so that is the only comparator: the run
  writes `chemdraw/wanted.txt`, you paste those answers into ChemDraw, Clean
  Up Structure, save each as CDXML, and run again with `--chemdraw DIR`.
  Both drawings then go through HexSketch's renderer, so the style never
  says which is which, and the pairs land in `results/ab-<run>.json`.
- The chemist's grading page, a claude.ai artifact: routes the checks could not
  settle, and the blind drawing pairs. `npm run llm-bench:grading -- push
  --runs RUN` writes its items to `grading/items/` (Claude puts them on the
  page); `npm run llm-bench:grading -- pull DIR` turns the grades saved from
  the page into `results/grades.json`, which the marking reads.
- `out/<run>/report.html`: every answer drawn beside the question and the
  answer key, with its measures and the model's reply. Not committed.
- `out/<run>/transcripts/`: every conversation in full.

To test the runner without spending anything, run the stand-in for OpenRouter:

```sh
node --experimental-strip-types tools/llm-bench/test/mock.ts 8788 &
LLM_BENCH_API=http://localhost:8788 OPENROUTER_API_KEY=test npm run llm-bench -- --model mock/model --repeats 1 --run mock
```
