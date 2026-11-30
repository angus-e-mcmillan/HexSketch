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

CONDITIONS = ['name', 'smiles', 'smiles-tools', 'hexsketch']

CONDITION_NAME = {
    'name': 'Names',
    'smiles': 'SMILES',
    'smiles-tools': 'SMILES + HexSketch tools',
    'hexsketch': 'HexSketch drawing + tools',
}
