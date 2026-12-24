import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';

import { formatOf, listed, lostInMolfile } from '../src/format.ts';

describe('the format Save writes', () => {
  it('writes ChemDraw XML back into a .cdxml', () => {
    assert.equal(formatOf('/home/ana/benzene.cdxml'), 'cdxml');
    assert.equal(formatOf('C:\\Users\\Ana\\benzene.cdxml'), 'cdxml');
  });

  it('writes a molfile back into a .mol, rather than CDXML', () => {
    // The whole point: a .mol written as CDXML is a file nothing can open,
    // because every reader trusts the extension before it looks inside.
    assert.equal(formatOf('/home/ana/benzene.mol'), 'mol');
  });

  it('does not care how the extension is capitalised', () => {
    assert.equal(formatOf('BENZENE.MOL'), 'mol');
    assert.equal(formatOf('Benzene.CdXmL'), 'cdxml');
  });

  it('treats a .xml as ChemDraw XML, which is what HexSketch writes', () => {
    assert.equal(formatOf('scheme.xml'), 'cdxml');
  });

  it('will not write over an SD file, which holds more than one structure', () => {
    // Saving one drawing back would throw away every other record in it.
    assert.equal(formatOf('library.sdf'), null);
  });

  it('will not write a drawing into a picture', () => {
    // A PNG HexSketch exported can be read back, but it is a picture and not
    // the document; Save asks where to put the drawing instead.
    assert.equal(formatOf('benzene.png'), null);
    assert.equal(formatOf('benzene.svg'), null);
    assert.equal(formatOf('benzene.pdf'), null);
  });

  it('has nothing to write over when no file is open', () => {
    assert.equal(formatOf(null), null);
    assert.equal(formatOf(undefined), null);
    assert.equal(formatOf(''), null);
  });

  it('does not mistake a folder with a dot in it for an extension', () => {
    assert.equal(formatOf('/home/ana/my.drawings/benzene'), null);
    assert.equal(formatOf('/home/ana/my.drawings/benzene.mol'), 'mol');
  });
});

describe('what a molfile would lose', () => {
  it('says nothing about a drawing that is only a structure', () => {
    assert.deepEqual(lostInMolfile([]), []);
  });

  it('names the arrows in a scheme', () => {
    assert.deepEqual(lostInMolfile([{ kind: 'arrow' }]), ['arrows']);
  });

  it('names everything a molfile cannot hold, in the order they are noticed', () => {
    const objects = [{ kind: 'shape' }, { kind: 'text' }, { kind: 'arrow' }];
    assert.deepEqual(lostInMolfile(objects), ['arrows', 'captions', 'shapes']);
  });

  it('counts a kind once however many there are', () => {
    const objects = [{ kind: 'arrow' }, { kind: 'arrow' }, { kind: 'arrow' }];
    assert.deepEqual(lostInMolfile(objects), ['arrows']);
  });
});

describe('listing what would be lost', () => {
  it('reads as a person would write it', () => {
    assert.equal(listed([]), '');
    assert.equal(listed(['arrows']), 'arrows');
    assert.equal(listed(['arrows', 'captions']), 'arrows and captions');
    assert.equal(listed(['arrows', 'captions', 'shapes']), 'arrows, captions and shapes');
  });
});
