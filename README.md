# PodToonz Renderer

A Node.js/Express API for rendering podcast videos from audio and scene clips using FFmpeg.

## Features

- **POST /render** - Accepts story metadata, audio URL, and scene clips; returns rendered MP4 video
- **GET /health** - Health check endpoint
- **MCP Server** - Remote Model Context Protocol endpoint for Claude Cowork integration
  - `render_podtoonz_video` tool - Render videos via Claude
  - `check_renderer_health` tool - Check renderer status
- Automatic scene processing: scaling to 1080x1920, frame rate normalization, duration trimming
- Audio overlay: original podcast audio mixed as master track
- Temporary file cleanup after each render
- Production-ready error handling
- Docker-ready with FFmpeg pre-installed
- Authless MCP server for Claude integration

## API Endpoints

### POST /render

Renders a video from audio and scene clips.

**Request Body:**
```json
{
  "story_id": "story-123",
  "audio_url": "https://example.com/podcast.mp3",
  "scenes": [
    {
      "url": "https://example.com/scene1.mp4",
      "duration": 5
    },
    {
      "url": "https://example.com/scene2.mp4",
      "duration": 8
    }
  ]
}
```

- `story_id` (string, required): Unique identifier for the story
- `audio_url` (string, required): URL to the podcast audio file
- `scenes` (array, required): Array of scenes to render
  - `url` (string): URL to the scene video clip
  - `duration` (number): Duration in seconds to use for this scene

**Response:**
- Success (200): Returns the rendered video as MP4 file
- Error (400): Missing or invalid request fields
- Error (500): Processing error with details

### GET /health

Health check endpoint.

**Response:**
```json
{
  "status": "ok"
}
```

## MCP Server (Remote Model Context Protocol)

The renderer exposes a remote MCP server compatible with Claude custom connectors (authless v1).

### MCP Endpoint

#### POST /mcp

MCP JSON-RPC 2.0 endpoint for tool execution.

**URL:** `https://podtoonz-renderer-production.up.railway.app/mcp`

**Authentication:** None required (authless)

**Request Body (JSON-RPC 2.0):**
```json
{
  "jsonrpc": "2.0",
  "method": "tools/call",
  "params": {
    "name": "render_podtoonz_video",
    "arguments": {
      "story_id": "story-123",
      "audio_url": "https://example.com/audio.mp3",
      "scenes": [
        {
          "url": "https://example.com/scene1.mp4",
          "duration": 5
        },
        {
          "url": "https://example.com/scene2.mp4",
          "duration": 8
        }
      ]
    }
  },
  "id": 1
}
```

**Response:**
```json
{
  "jsonrpc": "2.0",
  "result": {
    "content": [
      {
        "type": "text",
        "text": "{\"success\": true, \"story_id\": \"story-123\", \"message\": \"Video rendered successfully\", \"output_file\": \"/tmp/output_story-123.mp4\", \"size_bytes\": 5242880}"
      }
    ]
  },
  "id": 1
}
```

**Error Response:**
```json
{
  "jsonrpc": "2.0",
  "error": {
    "code": -32603,
    "message": "Internal error: [error details]"
  },
  "id": 1
}
```

### MCP Tool: render_podtoonz_video

Render a podcast video from audio and scene clips.

**Parameters:**
- `story_id` (string, required): Unique identifier for the story
- `audio_url` (string, required): URL to the podcast audio file
- `scenes` (array, required): Array of scene objects
  - `url` (string): URL to the scene video clip
  - `duration` (number): Duration in seconds for this scene

### MCP Tool: check_renderer_health

Check the health status of the renderer.

**Parameters:** None

**Response:**
```json
{
  "status": "ok",
  "timestamp": "2024-08-26T12:00:00.000Z"
}
```

## Local Setup

### Prerequisites

- Node.js 18+
- FFmpeg installed on system

### Installation

```bash
git clone <repo-url>
cd podtoonz-renderer
npm install
```

### Running Locally

```bash
npm start
```

Server listens on `http://localhost:3000`

For development with auto-reload:
```bash
npm run dev
```

### Testing

```bash
curl -X POST http://localhost:3000/render \
  -H "Content-Type: application/json" \
  -d '{
    "story_id": "test-1",
    "audio_url": "https://example.com/audio.mp3",
    "scenes": [
      {
        "url": "https://example.com/scene1.mp4",
        "duration": 5
      }
    ]
  }' \
  --output output.mp4
```

## Railway Deployment

### Prerequisites

- Railway account (https://railway.app)
- GitHub repository connected to Railway

### Steps

1. **Create a Railway Project**
   - Go to https://railway.app/dashboard
   - Click "New Project"
   - Select "Deploy from GitHub"
   - Connect your GitHub account if not already done
   - Select the `podtoonz-renderer` repository

2. **Configure Railway Service**
   - In the Railway dashboard, add environment variables if needed
   - Set `PORT` to your desired port (default: 3000)
   - Railway automatically detects and uses the Dockerfile

3. **Deploy**
   - Push to your main branch (or designated deployment branch)
   - Railway automatically builds and deploys
   - View logs in the Railway dashboard

4. **Access Your API**
   - Railway provides a public URL (e.g., `https://podtoonz-renderer-prod.up.railway.app`)
   - Use this URL for your render requests

### Environment Variables

Optional:
- `PORT` - Server port (default: 3000)

## Claude Cowork Integration

Connect PodToonz Renderer as a remote MCP server in Claude, Claude Code, or Claude Cowork.

### Setup Instructions

#### 1. Deploy to Railway

Follow the Railway Deployment section above. Your Railway app URL will be:
```
https://podtoonz-renderer-production.up.railway.app
```

#### 2. Connect Remote MCP Server in Claude

The MCP endpoint uses the official **Streamable HTTP** transport specification.

**Endpoint URL:**
```
https://podtoonz-renderer-production.up.railway.app/mcp
```

**How to Connect:**

**Option A: Claude Code Web App (Recommended)**
1. Open [claude.ai/code](https://claude.ai/code)
2. Click **Settings** → **Connections** (or **Integrations**)
3. Look for **MCP Servers** or **Custom Tools**
4. Click **Add Server** or **Add MCP Server**
5. Select **Remote MCP Server** or **URL**
6. Enter the endpoint URL: `https://podtoonz-renderer-production.up.railway.app/mcp`
7. Authentication: **None** (authless v1)
8. Click **Connect** or **Add**

**Option B: Claude.ai Custom Connector**
1. Go to [claude.ai](https://claude.ai)
2. Click **Settings** → **Connectors** or **Custom Connectors**
3. Click **"Add Connector"** or **"Add Custom MCP"**
4. Enter:
   - **Name:** PodToonz Renderer
   - **Server URL:** `https://podtoonz-renderer-production.up.railway.app/mcp`
   - **Type:** Remote MCP Server
   - **Auth:** None
5. Click **Save** or **Connect**

**Option C: Claude Cowork Desktop/CLI**
Use the `.claude/mcp.json` configuration:
```json
{
  "mcpServers": {
    "podtoonz-renderer": {
      "url": "https://podtoonz-renderer-production.up.railway.app/mcp",
      "type": "remote"
    }
  }
}
```

#### 3. Available Tools

Once connected, Claude has access to:

**`check_renderer_health`**
- Check if the PodToonz Renderer is online and healthy
- No parameters required
- Returns: `{"status": "ok", "timestamp": "..."}`

**`render_podtoonz_video`**
- Render a podcast video from audio and scene clips
- Parameters:
  - `story_id` (string): Unique identifier for the story
  - `audio_url` (string): URL to the podcast audio file
  - `scenes` (array): Array of scene objects, each with:
    - `url` (string): URL to the scene video clip
    - `duration` (number): Duration in seconds for this scene
- Returns: Success/failure status with output file path and size

### Example Claude Conversation

```
User: Can you render a video with this podcast audio and these 3 scene clips?
Audio: https://example.com/podcast.mp3
Scenes:
- https://example.com/scene1.mp4 (5 seconds)
- https://example.com/scene2.mp4 (8 seconds)
- https://example.com/scene3.mp4 (7 seconds)

Claude: I'll render that video for you using the PodToonz Renderer.
[Calls render_podtoonz_video tool]
[Returns: success=true, output_file=/tmp/output_story.mp4, size_bytes=5242880]

Your video has been rendered successfully! It's 1080x1920 resolution 
with all 3 scenes (20 seconds total) concatenated and the podcast audio overlaid as the master track.
```

### Technical Details

**MCP Version:** 2024-11-05

**Transport Protocol:** Streamable HTTP (RFC-compatible)
- POST requests for JSON-RPC tool calls
- GET requests establish SSE streams for notifications
- Client must accept both `application/json` and `text/event-stream`
- Stateless mode (no session management)

**Authentication:** None (authless v1)
- No OAuth required
- No API keys
- No bearer tokens
- Open for local/internal use

### Monitoring

- **Health Check:** `GET https://podtoonz-renderer-production.up.railway.app/health`
- **View Logs:** Railway dashboard → Project → Service logs
- **CI/CD Status:** Railway dashboard → Deployments
- **Monitor Performance:** Railway dashboard → Analytics

## Architecture

### Request Flow

1. Validate request payload
2. Download audio file from `audio_url`
3. Download each scene video from `scenes[].url`
4. Process each scene:
   - Scale/crop to 1080x1920
   - Normalize frame rate
   - Trim to requested duration
5. Concatenate all processed scenes
6. Overlay original audio as master track
7. Encode to H.264 video + AAC audio
8. Stream MP4 file as response
9. Clean up all temporary files

### Temporary Files

- All downloads and intermediate files stored in `./tmp` directory
- Automatically cleaned up after render completes (success or failure)
- Cleanup failure logged but does not affect API response

## Error Handling

- **Download errors**: Returned with descriptive message
- **FFmpeg errors**: Process failures caught and returned with details
- **Validation errors**: 400 response with field requirements
- **Server errors**: 500 response with error message

## Limitations & Future Work

- **Current**: Single render job at a time (request blocks until completion)
- **Future**: Job queue system for concurrent renders
- **Future**: S3 storage for output videos
- **Future**: Webhook notifications on completion
- **Future**: Advanced video effects and transitions

## Performance Considerations

- Video processing is CPU-intensive; expect 30-60 second render times for typical content
- File downloads depend on internet connection speed
- Temporary files require disk space equivalent to audio + all scene sizes
- Railway free tier may have CPU/memory constraints for large renders

## Troubleshooting

### FFmpeg not found
- Ensure FFmpeg is installed: `ffmpeg -version`
- In Docker, FFmpeg is pre-installed in the image

### Out of disk space
- Check `/tmp` directory size
- Ensure cleanup is running (check logs)
- Scale up container storage if needed

### Slow renders
- Railway free tier has limited CPU; consider upgrading
- Optimize scene clip sizes before upload
- Reduce number of scenes if possible

### Download timeouts
- Increase download timeout in code if needed
- Ensure URLs are publicly accessible
- Check internet connection

## License

MIT
