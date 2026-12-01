const fs = require('fs');
const path = require('path');

function walkDir(dir, callback) {
  fs.readdirSync(dir).forEach((f) => {
    let dirPath = path.join(dir, f);
    let isDirectory = fs.statSync(dirPath).isDirectory();
    isDirectory ? walkDir(dirPath, callback) : callback(path.join(dir, f));
  });
}

const targetDir = process.env.KIOTA_TARGET_DIR
  ? path.resolve(process.env.KIOTA_TARGET_DIR)
  : path.resolve(__dirname, '../src/lib/api/generated');

console.log(`🔧 Fixing Kiota imports in ${targetDir}...`);

walkDir(targetDir, (filePath) => {
  if (filePath.endsWith('.ts')) {
    const content = fs.readFileSync(filePath, 'utf8');
    // Replace .js' or .js"; with ' or ";
    let newContent = content.replace(/\.js(['"])/g, '$1');
    if (
      !newContent.startsWith('// @ts-nocheck\n') &&
      !newContent.startsWith('// @ts-nocheck\r\n')
    ) {
      newContent = `// @ts-nocheck\n${newContent}`;
    }
    if (content !== newContent) {
      fs.writeFileSync(filePath, newContent, 'utf8');
      console.log(`  ✅ Fixed: ${path.relative(targetDir, filePath)}`);
    }
  }
});

console.log('✨ Kiota imports fixed!');
