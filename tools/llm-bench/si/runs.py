"""The runs the Supporting Information is built from, and the order they appear in.

One list, imported by every script here, so a figure, a table and the answer book can never be
built from different sets of runs. The order is the order models appear in every figure and table.

Each entry is the run's directory name under ../out/ and the name to print for it.
"""

RUNS = [
    ('v3-gemini-sameprompt', 'gemini-3.1-flash-lite'),
    ('v3-glm-5-3-flash', 'glm-5.3-flash'),
    ('v3-deepseek-v4-1-flash', 'deepseek-v4.1-flash'),
    ('v3-gpt-6-luna', 'gpt-6-luna'),
    ('v3-claude-haiku-5-5', 'claude-haiku-5.5'),
]

# The laptop tier: models small enough to run on a chemist's own machine, reported on their own
# rather than mixed into RUNS. They are a different question -- whether the toolkit helps a model
# that could run beside the editor with no network at all -- and the five above are the paper's
# result. Sizes are the memory a 4-bit quantisation needs, which is what decides whether a laptop
# can hold one.
LOCAL = [
    ('v3-lfm-3-1-7b', 'lfm-3-1.7b', '1.7 B', '~1 GB'),
    ('v3-qwen3-5-9b', 'qwen3.5-9b', '9 B', '~5 GB'),
    ('v3-qwen3-30b-a3b', 'qwen3-30b-a3b', '30 B (3 B active)', '~17 GB'),
]

CONDITIONS = ['name', 'smiles', 'smiles-tools', 'hexsketch']

CONDITION_NAME = {
    'name': 'Names',
    'smiles': 'SMILES',
    'smiles-tools': 'SMILES + HexSketch tools',
    'hexsketch': 'HexSketch drawing + tools',
}
