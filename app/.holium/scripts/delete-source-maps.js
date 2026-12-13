import fs from 'fs';
import path from 'path';
import webpackPaths from '../configs/webpack.paths';

// Remove the *.js.map files webpack left in the dist folders. (rimraf without
// glob: true took '*.js.map' literally: it removed nothing on macOS and
// failed on Windows, where '*' is not allowed in a path.)
const removeMaps = (dir) => {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (name.endsWith('.js.map')) fs.rmSync(path.join(dir, name), { force: true });
  }
};

export default function deleteSourceMaps() {
  removeMaps(webpackPaths.distMainPath);
  removeMaps(webpackPaths.distRendererPath);
}
