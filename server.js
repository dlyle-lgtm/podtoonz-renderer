const express = require('express');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { HttpMcpServer } = require('./mcp-server.js');

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;
const TEMP_DIR = path.join(__dirname, 'tmp');
const MCP_API_KEY = process.env.MCP_API_KEY || 'default-dev-key';

if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

const unlink = promisify(fs.unlink);
const writeFile = promisify(fs.writeFile);

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

async function performRender(renderParams) {
  const { story_id, audio_url, scenes } = renderParams;

  if (!story_id || !audio_url || !Array.isArray(scenes) || scenes.length === 0) {
    throw new Error('Missing required fields: story_id, audio_url, scenes array');
  }

  const tempFiles = [];
  let outputFile = null;

  try {
    const audioFile = await downloadFile(audio_url, `audio_${story_id}.mp3`);
    tempFiles.push(audioFile);

    const processedScenes = [];
    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (!scene.url || !scene.duration) {
        throw new Error(`Scene ${i} missing url or duration`);
      }

      const sceneFile = await downloadFile(scene.url, `scene_${story_id}_${i}.mp4`);
      tempFiles.push(sceneFile);

      const processedScene = await processScene(
        sceneFile,
        `scene_${story_id}_${i}_processed.mp4`,
        scene.duration
      );
      tempFiles.push(processedScene);
      processedScenes.push(processedScene);
    }

    outputFile = path.join(TEMP_DIR, `output_${story_id}.mp4`);
    await concatenateAndRender(processedScenes, audioFile, outputFile);

    const fileContent = fs.readFileSync(outputFile);
    const sizeBytes = fileContent.length;

    return {
      fileContent,
      sizeBytes,
      outputFile
    };
  } finally {
    for (const file of tempFiles) {
      try {
        await unlink(file);
      } catch (e) {
        console.warn(`Failed to delete temp file ${file}:`, e.message);
      }
    }
    if (outputFile) {
      try {
        await unlink(outputFile);
      } catch (e) {
        console.warn(`Failed to delete output file ${outputFile}:`, e.message);
      }
    }
  }
}

app.post('/render', async (req, res) => {
  const { story_id, audio_url, scenes } = req.body;

  try {
    const result = await performRender({ story_id, audio_url, scenes });
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="podtoonz_${story_id}.mp4"`);
    res.send(result.fileContent);
  } catch (error) {
    console.error('Render error:', error);
    res.status(500).json({
      error: 'Render failed',
      message: error.message
    });
  }
});

async function downloadFile(url, filename) {
  const filepath = path.join(TEMP_DIR, filename);

  try {
    const response = await axios({
      method: 'get',
      url: url,
      responseType: 'stream',
      timeout: 60000
    });

    return new Promise((resolve, reject) => {
      const writer = fs.createWriteStream(filepath);
      response.data.pipe(writer);

      writer.on('finish', () => resolve(filepath));
      writer.on('error', (err) => {
        fs.unlink(filepath, () => {});
        reject(new Error(`Failed to download ${url}: ${err.message}`));
      });
      response.data.on('error', (err) => {
        fs.unlink(filepath, () => {});
        reject(new Error(`Download stream error for ${url}: ${err.message}`));
      });
    });
  } catch (error) {
    throw new Error(`Download failed for ${url}: ${error.message}`);
  }
}

async function processScene(inputPath, outputPath, durationSeconds) {
  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .size('1080x1920')
      .videoCodec('libx264')
      .audioCodec('aac')
      .duration(durationSeconds)
      .outputOptions([
        '-c:v libx264',
        '-preset medium',
        '-c:a aac',
        '-aspect 9:16'
      ])
      .on('error', (err) => {
        reject(new Error(`FFmpeg scene processing failed: ${err.message}`));
      })
      .on('end', () => {
        resolve(path.join(TEMP_DIR, outputPath));
      })
      .save(path.join(TEMP_DIR, outputPath));
  });
}

async function concatenateAndRender(scenePaths, audioPath, outputPath) {
  return new Promise((resolve, reject) => {
    if (scenePaths.length === 0) {
      reject(new Error('No scenes to concatenate'));
      return;
    }

    let command = ffmpeg();

    for (const scenePath of scenePaths) {
      command = command.input(scenePath);
    }

    command
      .input(audioPath)
      .on('error', (err) => {
        reject(new Error(`FFmpeg concatenation failed: ${err.message}`));
      })
      .on('end', () => {
        resolve();
      })
      .complexFilter([
        `${Array.from({ length: scenePaths.length }, (_, i) => `[${i}:v]`).join('')}concat=n=${scenePaths.length}:v=1:a=0[v]`
      ])
      .outputOptions([
        '-map', '[v]',
        '-map', `${scenePaths.length}:a`,
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-c:a', 'aac',
        '-b:a', '128k'
      ])
      .save(outputPath);
  });
}

const mcpServer = new HttpMcpServer(performRender, MCP_API_KEY);

const validateMcpAuth = (req, res, next) => {
  const authHeader = req.headers.authorization;
  if (!mcpServer.validateApiKey(authHeader)) {
    return res.status(401).json({ error: 'Unauthorized: Invalid or missing API key' });
  }
  next();
};

app.get('/mcp/tools', validateMcpAuth, (req, res) => {
  res.json({ tools: mcpServer.getToolDefinitions() });
});

app.post('/mcp', validateMcpAuth, async (req, res) => {
  try {
    const response = await mcpServer.handleJsonRpcRequest(req.body);
    res.status(200).json(response);
  } catch (error) {
    console.error('MCP error:', error);
    res.status(500).json({
      jsonrpc: '2.0',
      error: { code: -32603, message: error.message },
      id: req.body.id
    });
  }
});

app.listen(PORT, () => {
  console.log(`PodToonz Renderer listening on port ${PORT}`);
  console.log(`MCP endpoint: POST /mcp (requires Authorization: Bearer <MCP_API_KEY>)`);
  console.log(`MCP tools: GET /mcp/tools (requires Authorization: Bearer <MCP_API_KEY>)`);
});
