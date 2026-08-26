# PodToonz Renderer

A Node.js/Express API for rendering podcast videos from audio and scene clips using FFmpeg.

## Features

- **POST /render** - Accepts story metadata, audio URL, and scene clips; returns rendered MP4 video
- **GET /health** - Health check endpoint
- Automatic scene processing: scaling to 1080x1920, frame rate normalization, duration trimming
- Audio overlay: original podcast audio mixed as master track
- Temporary file cleanup after each render
- Production-ready error handling
- Docker-ready with FFmpeg pre-installed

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

No required environment variables. Optional:
- `PORT` - Server port (default: 3000)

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
