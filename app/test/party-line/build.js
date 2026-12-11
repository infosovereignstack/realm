// Bundle the real bridge (main process) and GaleneLine (page) for the test.
const path = require('path');
const esbuild = require('esbuild');
const app = path.resolve(__dirname, '../..');
const stub = {
  name: 'api-stub',
  setup(b) {
    b.onResolve({ filter: /^\.\.\/\.\.\/api$/ }, () => ({
      path: path.join(__dirname, 'api-stub.ts'),
    }));
  },
};
Promise.all([
  esbuild.build({
    entryPoints: [path.join(app, 'src/os/services/ship/trunk/trunk.bridge.ts')],
    bundle: true, platform: 'node', format: 'cjs', external: ['electron', 'electron-log'],
    outfile: path.join(__dirname, 'build/bridge.js'), plugins: [stub],
    tsconfig: path.join(app, 'tsconfig.json'),
  }),
  esbuild.build({
    entryPoints: [path.join(__dirname, 'page.ts')],
    bundle: true, platform: 'browser', format: 'iife',
    outfile: path.join(__dirname, 'www/page.js'),
    tsconfig: path.join(app, 'tsconfig.json'),
  }),
]).then(() => console.log('built'), (e) => { console.error(e); process.exit(1); });
