/** Stands in for src/core/cross-encoder-process.ts. A question that names a mishap brings it about. */
const { broken } = JSON.parse(process.argv[2]);
if (broken) process.exit(3);
process.on('disconnect', () => process.exit());
process.on('message', ({ id, question, passages }) => {
  if (question === 'crash') process.exit(7);
  if (question === 'hang') for (;;);
  if (question === 'secrets') { process.send({ id, scores: Object.keys(process.env).filter((n) => /KEY/.test(n)).map(() => 1) }); return; }
  setTimeout(() => process.send({ id, scores: passages.map((p) => p.length) }), question === 'slow' ? 1500 : 0);
});
process.send('ready');
