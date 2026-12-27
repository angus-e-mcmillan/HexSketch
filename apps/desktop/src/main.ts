import './style.css';
import { enter } from './gate.ts';

/** HexSketch starts here. The editor is not so much as loaded until somebody is signed in. */
void enter().then(() => import('./editor.ts'));
