// marks.test.mjs から4つ同時に起こされる書き手
import { markOpened, markTriage } from '../lib/marks.js';
const k = process.argv[2];
for (let i = 0; i < 25; i++) { await markOpened('peer0', [`${k}-${i}`, 'same']).then((f) => { if (f.includes('same')) process.stdout.write('S'); }); await markTriage('peer0', `${k}-${i}`, 'done'); }
