#!/usr/bin/env node
/**
 * MCP Flow Test
 * Tests the Streamable HTTP MCP server endpoint for Claude integration
 */

const http = require('http');

const MCP_ENDPOINT = 'http://localhost:3000/mcp';
const HEADERS = {
  'Content-Type': 'application/json',
  'Accept': 'application/json, text/event-stream'
};

function parseSSEData(response) {
  // Parse Server-Sent Events response
  const lines = response.split('\n');
  const messages = [];
  for (const line of lines) {
    if (line.startsWith('data: ')) {
      try {
        messages.push(JSON.parse(line.substring(6)));
      } catch (e) {
        // Ignore parsing errors
      }
    }
  }
  return messages;
}

function makeRequest(method, body) {
  return new Promise((resolve, reject) => {
    const url = new URL(MCP_ENDPOINT);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname,
      method: method,
      headers: HEADERS
    };

    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const messages = parseSSEData(data);
          resolve({
            status: res.statusCode,
            messages: messages,
            raw: data
          });
        } catch (err) {
          reject(err);
        }
      });
    });

    req.on('error', reject);
    req.setTimeout(5000);

    if (body) {
      req.write(JSON.stringify(body));
    }
    req.end();
  });
}

async function runTests() {
  console.log('🧪 PodToonz Renderer MCP Flow Tests\n');

  try {
    // Test 1: Initialize
    console.log('Test 1: MCP Initialize');
    console.log('  Sending: initialize request with protocol version 2024-11-05');
    const initResult = await makeRequest('POST', {
      jsonrpc: '2.0',
      method: 'initialize',
      params: {
        protocolVersion: '2024-11-05',
        capabilities: {},
        clientInfo: {
          name: 'test-client',
          version: '1.0.0'
        }
      },
      id: 1
    });

    if (initResult.messages.length > 0 && initResult.messages[0].result) {
      const result = initResult.messages[0].result;
      console.log(`  ✓ Initialize success`);
      console.log(`    - Protocol: ${result.protocolVersion}`);
      console.log(`    - Server: ${result.serverInfo.name} v${result.serverInfo.version}`);
      console.log(`    - Capabilities: ${JSON.stringify(result.capabilities)}\n`);
    } else {
      console.log(`  ✗ Initialize failed`);
      console.log(`    Response: ${JSON.stringify(initResult.messages[0])}\n`);
      process.exit(1);
    }

    // Test 2: List Tools
    console.log('Test 2: tools/list');
    console.log('  Sending: tools/list request');
    const listResult = await makeRequest('POST', {
      jsonrpc: '2.0',
      method: 'tools/list',
      params: {},
      id: 2
    });

    if (listResult.messages.length > 0 && listResult.messages[0].result) {
      const tools = listResult.messages[0].result.tools;
      console.log(`  ✓ tools/list success`);
      console.log(`    - Found ${tools.length} tools:`);
      for (const tool of tools) {
        console.log(`      • ${tool.name}: ${tool.description}`);
      }
      console.log();
    } else {
      console.log(`  ✗ tools/list failed`);
      console.log(`    Response: ${JSON.stringify(listResult.messages[0])}\n`);
      process.exit(1);
    }

    // Test 3: Call check_renderer_health
    console.log('Test 3: tools/call (check_renderer_health)');
    console.log('  Sending: tools/call check_renderer_health');
    const healthResult = await makeRequest('POST', {
      jsonrpc: '2.0',
      method: 'tools/call',
      params: {
        name: 'check_renderer_health',
        arguments: {}
      },
      id: 3
    });

    if (healthResult.messages.length > 0 && healthResult.messages[0].result) {
      const content = healthResult.messages[0].result.content[0];
      console.log(`  ✓ check_renderer_health success`);
      console.log(`    - Response: ${content.text}`);
      console.log();
    } else {
      console.log(`  ✗ check_renderer_health failed`);
      console.log(`    Response: ${JSON.stringify(healthResult.messages[0])}\n`);
      process.exit(1);
    }

    // Test 4: Verify tool schema
    console.log('Test 4: Tool Schema Validation');
    const renderToolSchema = listResult.messages[0].result.tools.find(t => t.name === 'render_podtoonz_video');
    if (renderToolSchema) {
      console.log(`  ✓ render_podtoonz_video found`);
      const props = renderToolSchema.inputSchema.properties;
      console.log(`    - Required fields: ${renderToolSchema.inputSchema.required.join(', ')}`);
      console.log(`    - story_id: ${props.story_id.type} - ${props.story_id.description}`);
      console.log(`    - audio_url: ${props.audio_url.type} - ${props.audio_url.description}`);
      console.log(`    - scenes: ${props.scenes.type} (array of scene objects)`);
      console.log();
    } else {
      console.log(`  ✗ render_podtoonz_video schema not found\n`);
      process.exit(1);
    }

    console.log('✅ All MCP flow tests passed!');
    console.log('\nNext steps:');
    console.log('1. Commit and push changes: git add -A && git commit -m "..."');
    console.log('2. Deploy to Railway');
    console.log('3. Add remote MCP server in Claude at:');
    console.log('   https://podtoonz-renderer-production.up.railway.app/mcp');

  } catch (error) {
    console.error('❌ Test failed:', error.message);
    process.exit(1);
  }
}

runTests();
