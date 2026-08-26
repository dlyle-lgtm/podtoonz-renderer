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
- Bearer token authentication for MCP endpoints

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

The renderer exposes a remote MCP server compatible with Claude Cowork custom connectors.

### MCP Endpoints

#### GET /mcp/tools

Lists available MCP tools.

**Authentication:** Bearer token required
```bash
curl -H "Authorization: Bearer YOUR_API_KEY" \
  https://your-railway-app.up.railway.app/mcp/tools
```

**Response:**
```json
{
  "tools": [
    {
      "name": "render_podtoonz_video",
      "description": "Render a podcast video from audio and scene clips",
      "inputSchema": { ... }
    },
    {
      "name": "check_renderer_health",
      "description": "Check the health status of the renderer",
      "inputSchema": { ... }
    }
  ]
}
```

#### POST /mcp

MCP JSON-RPC endpoint for tool execution.

**Authentication:** Bearer token required in Authorization header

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
    "type": "text",
    "text": "{\"success\": true, \"story_id\": \"story-123\", \"message\": \"Video rendered successfully\", \"output_file\": \"/tmp/output_story-123.mp4\", \"size_bytes\": 5242880}"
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
- `MCP_API_KEY` - Bearer token for MCP endpoint authentication (default: "default-dev-key")

**Important:** Set a strong `MCP_API_KEY` in production:
```bash
# In Railway dashboard, add this to environment variables
MCP_API_KEY=your-secure-random-api-key-here
```

## Claude Cowork Integration

Connect PodToonz Renderer as a remote MCP tool in Claude Cowork.

### Setup Instructions

1. **Deploy to Railway**
   - Follow the Railway Deployment section above
   - Note your Railway app URL: `https://your-app-name.up.railway.app`
   - Set `MCP_API_KEY` environment variable in Railway dashboard

2. **Connect in Claude**
   - Open Claude Cowork or claude.ai/code
   - Go to Settings → Custom Connectors (or Connectors)
   - Select "Add Remote MCP Server"
   - Enter the following:
     - **Server Name:** PodToonz Renderer
     - **Base URL:** `https://your-app-name.up.railway.app`
     - **API Key:** Use the `MCP_API_KEY` you set in Railway
     - **Type:** Remote MCP Server

3. **Start Using**
   - Claude now has access to:
     - `render_podtoonz_video` - to render podcast videos
     - `check_renderer_health` - to check renderer status
   - Ask Claude: "Render a video from this audio and these scenes"

### Example Claude Conversation

```
User: Can you render a video from this audio URL and these 3 scenes?

Claude: I'll render that video for you using the PodToonz Renderer.
[Uses render_podtoonz_video tool]
[Returns: success=true, output_file=..., size_bytes=...]

Your video has been rendered successfully! 
It's 1080x1920 resolution with all 3 scenes concatenated and the audio overlaid.
```

### Monitoring

- View logs: Railway dashboard → Project → Service logs
- Check status: `/health` endpoint
- Monitor build/deploy status in Railway dashboard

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
