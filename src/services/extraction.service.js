// Extraction Service - handles PDF text extraction via Python
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const config = require('../config/environment');
const { extractJsonFromText } = require('../utils/helpers');

function getPythonCommand() {
  return fs.existsSync(config.VENV_PYTHON) ? config.VENV_PYTHON : 'python';
}

function runExtraction(pdfPath) {
  return new Promise((resolve, reject) => {
    const pythonCmd = getPythonCommand();
    const proc = spawn(pythonCmd, [config.EXTRACTION_SCRIPT, '--extract-only', pdfPath], {
      cwd: path.dirname(require.main.filename),
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', (d) => {
      const chunk = d.toString();
      stdout += chunk;
      process.stdout.write(`[EXTRACT] ${chunk}`);
    });

    proc.stderr.on('data', (d) => {
      const chunk = d.toString();
      stderr += chunk;
      process.stderr.write(`[EXTRACT_ERR] ${chunk}`);
    });

    proc.on('error', (err) => reject(err));

    proc.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr || stdout || `Extraction process exited with code ${code}`));
        return;
      }
      const json = extractJsonFromText(stdout);
      if (!json) {
        reject(new Error('Extraction succeeded but no JSON output was found'));
        return;
      }
      resolve(json);
    });
  });
}

module.exports = {
  runExtraction,
  getPythonCommand
};
