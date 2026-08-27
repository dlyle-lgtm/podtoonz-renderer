const express = require('express');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs');
const path = require('path');
const { promisify } = require('util');
const { createMcpServer } = require('./mcp-server.js');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');

const app = express();

// Log SDK version at startup
try {
  const sdkPkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'node_modules/@modelcontextprotocol/sdk/package.json'), 'utf-8'));
  console.log(`[STARTUP] @modelcontextprotocol/sdk version: ${sdkPkg.version}`);
} catch (e) {
  console.log(`[STARTUP] Could not read SDK version: ${e.message}`);
}
console.log(`[STARTUP] Node.js version: ${process.version}`);

// Standard JSON body parser with reasonable limit
app.use(express.json({
  type: ['application/json', 'application/*+json'],
  limit: '50mb'
}));

// CORS headers
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, MCP-Protocol-Version');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, DELETE');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Diagnostic middleware for MCP requests
app.use((req, res, next) => {
  if (req.path === '/mcp') {
    const timestamp = new Date().toISOString();
    const requestId = Math.random().toString(36).substr(2, 9);

    // Log incoming request
    console.log(`[${timestamp}] [${requestId}] MCP REQUEST START`);
    console.log(`  Method: ${req.method}`);
    console.log(`  Path: ${req.path}`);
    console.log(`  Content-Type: ${req.get('content-type') || 'not set'}`);
    console.log(`  Accept: ${req.get('accept') || 'not set'}`);
    console.log(`  MCP-Protocol-Version (header): ${req.get('mcp-protocol-version') || 'not set'}`);
    console.log(`  User-Agent: ${req.get('user-agent') || 'not set'}`);
    console.log(`  Content-Length: ${req.get('content-length') || 'not set'}`);

    // Log body type and MCP method
    if (req.body) {
      const bodyType = typeof req.body === 'string' ? 'string' : 'object';
      const mcpMethod = req.body?.method || 'unknown';
      console.log(`  Body type: ${bodyType}`);
      console.log(`  MCP method: ${mcpMethod}`);

      // Log initialize-specific details
      if (mcpMethod === 'initialize' && req.body.params) {
        console.log(`  [initialize] jsonrpc: ${req.body.jsonrpc}`);
        console.log(`  [initialize] id: ${req.body.id}`);
        console.log(`  [initialize] protocolVersion (body): ${req.body.params.protocolVersion}`);
        console.log(`  [initialize] clientInfo.name: ${req.body.params.clientInfo?.name || 'not set'}`);
        console.log(`  [initialize] clientInfo.version: ${req.body.params.clientInfo?.version || 'not set'}`);
        console.log(`  [initialize] capabilities keys: ${Object.keys(req.body.params.capabilities || {}).join(', ') || '(none)'}`);
      }
    } else {
      console.log(`  Body type: undefined`);
    }

    // Intercept response to capture body and status
    const originalJson = res.json.bind(res);
    const originalSend = res.send.bind(res);
    let responseBody = '';
    let responseCaptured = false;

    res.json = function(data) {
      if (!responseCaptured) {
        responseBody = JSON.stringify(data);
        responseCaptured = true;
        console.log(`[${timestamp}] [${requestId}] RESPONSE STATUS: ${this.statusCode}`);
        console.log(`[${timestamp}] [${requestId}] RESPONSE Content-Type: ${this.get('content-type') || 'not set'}`);
        console.log(`[${timestamp}] [${requestId}] RESPONSE BODY (first 2KB):`);
        console.log(responseBody.substring(0, 2048));
      }
      return originalJson.call(this, data);
    };

    res.send = function(data) {
      if (!responseCaptured) {
        responseBody = typeof data === 'string' ? data : JSON.stringify(data);
        responseCaptured = true;
        console.log(`[${timestamp}] [${requestId}] RESPONSE STATUS: ${this.statusCode}`);
        console.log(`[${timestamp}] [${requestId}] RESPONSE Content-Type: ${this.get('content-type') || 'not set'}`);
        console.log(`[${timestamp}] [${requestId}] RESPONSE BODY (first 2KB):`);
        console.log(responseBody.substring(0, 2048));
      }
      return originalSend.call(this, data);
    };

    // Attach diagnostic info to request for use in handler
    req.mcpDiagnostics = { timestamp, requestId };
  }
  next();
});

const PORT = process.env.PORT || 3000;
const TEMP_DIR = path.join(__dirname, 'tmp');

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

// MCP Handler - POST only (stateless pattern)
app.post('/mcp', async (req, res) => {
  const { timestamp, requestId } = req.mcpDiagnostics || {
    timestamp: new Date().toISOString(),
    requestId: Math.random().toString(36).substr(2, 9)
  };

  const mcpMethod = req.body?.method || 'unknown';

  console.log(`[${timestamp}] [${requestId}] TRANSPORT: Creating new StreamableHTTPServerTransport...`);

  const server = createMcpServer(performRender);
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined
  });

  // Cleanup on response close
  res.on('close', () => {
    console.log(`[${timestamp}] [${requestId}] RESPONSE: Closed by client/server`);
    transport.close().catch(err => {
      console.error(`[${timestamp}] [${requestId}] TRANSPORT: Close error - ${err.name}: ${err.message}`);
    });
    server.close().catch(err => {
      console.error(`[${timestamp}] [${requestId}] SERVER: Close error - ${err.name}: ${err.message}`);
    });
  });

  try {
    console.log(`[${timestamp}] [${requestId}] TRANSPORT: Connecting server to transport...`);
    await server.connect(transport);
    console.log(`[${timestamp}] [${requestId}] TRANSPORT: Connected successfully`);

    console.log(`[${timestamp}] [${requestId}] TRANSPORT: Calling handleRequest with body type=${typeof req.body}, method=${mcpMethod}`);
    await transport.handleRequest(req, res, req.body);

    console.log(`[${timestamp}] [${requestId}] RESPONSE: handleRequest completed, status=${res.statusCode}`);
  } catch (error) {
    console.error(`[${timestamp}] [${requestId}] ERROR: Exception during MCP processing`);
    console.error(`[${timestamp}] [${requestId}] ERROR: Name: ${error.name || 'unknown'}`);
    console.error(`[${timestamp}] [${requestId}] ERROR: Message: ${error.message}`);
    console.error(`[${timestamp}] [${requestId}] ERROR: Code: ${error.code || 'none'}`);
    console.error(`[${timestamp}] [${requestId}] ERROR: Stack:`);
    console.error(error.stack);

    if (!res.headersSent) {
      console.log(`[${timestamp}] [${requestId}] RESPONSE: Headers not sent, sending 500 error`);
      res.status(500).json({
        jsonrpc: '2.0',
        error: {
          code: -32603,
          message: error.message
        }
      });
    } else {
      console.log(`[${timestamp}] [${requestId}] RESPONSE: Headers already sent, cannot send error response`);
    }
  }
});

// MCP Handler - GET returns 405 (no long-lived SSE stream)
app.get('/mcp', (req, res) => {
  console.log(`[MCP] GET /mcp - returning 405 Method Not Allowed (stateless mode)`);
  res.status(405).set('Allow', 'POST').json({
    error: 'Method Not Allowed',
    message: 'Use POST for MCP requests (stateless Streamable HTTP)'
  });
});

// MCP Handler - DELETE returns 405
app.delete('/mcp', (req, res) => {
  console.log(`[MCP] DELETE /mcp - returning 405 Method Not Allowed`);
  res.status(405).set('Allow', 'POST').json({
    error: 'Method Not Allowed'
  });
});

// Diagnostic endpoint to verify MCP configuration
app.get('/mcp-debug', (req, res) => {
  res.json({
    status: 'ok',
    transport: 'streamable-http',
    protocol: '2024-11-05',
    auth: 'none',
    authHeaders: 'none - no WWW-Authenticate sent',
    tools: [
      'check_renderer_health',
      'render_podtoonz_video'
    ],
    endpoints: {
      health: 'GET /health',
      mcp: 'POST /mcp (JSON-RPC 2.0)',
      render: 'POST /render (video rendering)'
    },
    cors: {
      allowOrigin: '*',
      allowMethods: 'GET, POST, OPTIONS, PUT, DELETE',
      allowHeaders: 'Origin, X-Requested-With, Content-Type, Accept, MCP-Protocol-Version'
    },
    diagnostic: {
      port: PORT,
      environment: 'production',
      timestamp: new Date().toISOString()
    }
  });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`PodToonz Renderer listening on 0.0.0.0:${PORT}`);
  console.log(`MCP endpoint: https://podtoonz-renderer-production.up.railway.app/mcp`);
  console.log(`Health check: https://podtoonz-renderer-production.up.railway.app/health`);
  console.log(`REST API: POST /render (no auth required)`);
});
