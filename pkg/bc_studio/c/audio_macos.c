// Live speaker output for the studio, over one CoreAudio output queue.
//
// The UI thread pushes interleaved stereo floats into a ring. The queue's own
// thread takes them out one small buffer at a time. Every break in the signal
// (start, underrun, dropped backlog, clear) goes through splice(), which fades
// from the last sample played, so none of them clicks.

#include <AudioToolbox/AudioQueue.h>
#include <os/lock.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

enum {
    CHANNELS = 2,
    BUFFERS = 4,
    BUFFER_FRAMES = 512,
    RING_FRAMES = 16384, // A power of two.
    PRIME_MS = 25,       // Buffered before sound starts, to ride out timer jitter.
    KEEP_MS = 30,        // Left after a backlog is dropped.
    LIMIT_MS = 60        // The most latency the ring may add.
};

static const float FADE_STEP = 1.0f / 128.0f;
static const float GAIN_STEP = 1.0f / 256.0f;

typedef struct {
    AudioQueueRef queue;
    os_unfair_lock lock; // Guards everything below.
    size_t read;
    size_t count;
    size_t prime;
    size_t keep;
    size_t limit;
    bool playing;
    bool muted;
    float gain;
    float fade;
    float tail[CHANNELS];
    float last[CHANNELS];
    float ring[RING_FRAMES * CHANNELS];
} Player;

static Player *player_of(uint64_t handle) { return (Player *)(uintptr_t)handle; }

static float clean(float x) {
    if (x > 1.0f) return 1.0f;
    if (x < -1.0f) return -1.0f;
    return x == x ? x : 0.0f;
}

// Starts a short fade from the last sample played to whatever comes next.
static void splice(Player *p) {
    memcpy(p->tail, p->last, sizeof p->tail);
    p->fade = 0.0f;
}

static void drop_oldest(Player *p, size_t frames) {
    p->read = (p->read + frames) % RING_FRAMES;
    p->count -= frames;
    splice(p);
}

static void render(Player *p, float *out, size_t frames) {
    os_unfair_lock_lock(&p->lock);
    const float target = p->muted ? 0.0f : 1.0f;
    for (size_t i = 0; i < frames; i++) {
        if (p->playing ? p->count == 0 : p->count >= p->prime) {
            p->playing = !p->playing;
            splice(p);
        }
        for (size_t c = 0; c < CHANNELS; c++) {
            const float in = p->playing ? p->ring[p->read * CHANNELS + c] : 0.0f;
            p->last[c] = in * p->fade + p->tail[c] * (1.0f - p->fade);
            out[i * CHANNELS + c] = clean(p->last[c] * p->gain);
        }
        if (p->playing) {
            p->read = (p->read + 1) % RING_FRAMES;
            p->count--;
        }
        if (p->fade < 1.0f) p->fade += FADE_STEP;
        if (p->gain < target) p->gain += GAIN_STEP;
        if (p->gain > target) p->gain -= GAIN_STEP;
    }
    os_unfair_lock_unlock(&p->lock);
}

static void refill(void *user, AudioQueueRef queue, AudioQueueBufferRef buffer) {
    render(user, buffer->mAudioData, BUFFER_FRAMES);
    buffer->mAudioDataByteSize = BUFFER_FRAMES * CHANNELS * sizeof(float);
    // This only fails while the queue is being torn down.
    (void)AudioQueueEnqueueBuffer(queue, buffer, 0, NULL);
}

// Returns zero when there is nothing to play through.
uint64_t bc_audio_open(uint32_t sample_rate) {
    if (sample_rate < 8000 || sample_rate > 192000) return 0;
    Player *p = calloc(1, sizeof *p);
    if (!p) return 0;
    p->lock = OS_UNFAIR_LOCK_INIT;
    p->prime = (size_t)sample_rate * PRIME_MS / 1000;
    p->keep = (size_t)sample_rate * KEEP_MS / 1000;
    p->limit = (size_t)sample_rate * LIMIT_MS / 1000;
    p->gain = 1.0f;
    p->fade = 1.0f;

    const AudioStreamBasicDescription format = {
        .mSampleRate = sample_rate,
        .mFormatID = kAudioFormatLinearPCM,
        .mFormatFlags = kAudioFormatFlagsNativeFloatPacked,
        .mBytesPerPacket = CHANNELS * sizeof(float),
        .mFramesPerPacket = 1,
        .mBytesPerFrame = CHANNELS * sizeof(float),
        .mChannelsPerFrame = CHANNELS,
        .mBitsPerChannel = 8 * sizeof(float),
    };
    if (AudioQueueNewOutput(&format, refill, p, NULL, NULL, 0, &p->queue) != noErr) {
        free(p);
        return 0;
    }
    bool ready = true;
    for (int i = 0; ready && i < BUFFERS; i++) {
        AudioQueueBufferRef buffer = NULL;
        ready = AudioQueueAllocateBuffer(p->queue, BUFFER_FRAMES * CHANNELS * sizeof(float), &buffer) == noErr;
        if (ready) refill(p, p->queue, buffer);
    }
    if (!ready || AudioQueueStart(p->queue, NULL) != noErr) {
        AudioQueueDispose(p->queue, true);
        free(p);
        return 0;
    }
    return (uint64_t)(uintptr_t)p;
}

void bc_audio_push(uint64_t handle, const float *samples, size_t float_count) {
    Player *p = player_of(handle);
    size_t frames = float_count / CHANNELS;
    if (!p || !samples || frames == 0) return;
    if (frames > RING_FRAMES) {
        samples += (frames - RING_FRAMES) * CHANNELS;
        frames = RING_FRAMES;
    }
    os_unfair_lock_lock(&p->lock);
    if (p->count + frames > RING_FRAMES) drop_oldest(p, p->count + frames - RING_FRAMES);
    for (size_t i = 0; i < frames; i++) {
        const size_t at = (p->read + p->count + i) % RING_FRAMES;
        for (size_t c = 0; c < CHANNELS; c++) p->ring[at * CHANNELS + c] = clean(samples[i * CHANNELS + c]);
    }
    p->count += frames;
    if (p->count > p->limit) drop_oldest(p, p->count - p->keep);
    os_unfair_lock_unlock(&p->lock);
}

uint64_t bc_audio_queued_frames(uint64_t handle) {
    Player *p = player_of(handle);
    if (!p) return 0;
    os_unfair_lock_lock(&p->lock);
    const uint64_t count = p->count;
    os_unfair_lock_unlock(&p->lock);
    return count;
}

// A muted player keeps consuming, so unmuting joins the sound in progress.
void bc_audio_set_muted(uint64_t handle, uint32_t muted) {
    Player *p = player_of(handle);
    if (!p) return;
    os_unfair_lock_lock(&p->lock);
    p->muted = muted != 0;
    os_unfair_lock_unlock(&p->lock);
}

// What the queue already holds, 43 ms at most, still plays out.
void bc_audio_clear(uint64_t handle) {
    Player *p = player_of(handle);
    if (!p) return;
    os_unfair_lock_lock(&p->lock);
    drop_oldest(p, p->count);
    p->playing = false;
    os_unfair_lock_unlock(&p->lock);
}

void bc_audio_close(uint64_t handle) {
    Player *p = player_of(handle);
    if (!p) return;
    // Synchronous, and outside the lock: a callback in flight has to finish.
    AudioQueueStop(p->queue, true);
    AudioQueueDispose(p->queue, true);
    free(p);
}
