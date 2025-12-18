/**
 * Audio Worklet Processor
 * Runs high-quality downsampling to 16kHz
 */

class AudioProcessor extends AudioWorkletProcessor {
    constructor() {
        super();
        // Buffer for resampling (approx 100ms at 16kHz)
        // We want to send chunks of 512 samples at 16kHz (32ms) to VAD
        // Or larger chunks. 1536 samples (96ms) is a good balance.
        this.targetSampleRate = 16000;
        this.bufferSize = 2048; // Accumulate enough data
        this.buffer = new Float32Array(this.bufferSize);
        this.bufferIndex = 0;

        // Resampling state
        this.remainder = 0;
    }

    process(inputs, outputs, parameters) {
        const input = inputs[0];
        if (!input || !input[0]) return true;

        const inputChannel = input[0];
        const inputLength = inputChannel.length;

        // We assume input sample rate is 44.1 or 48kHz (global sampleRate)
        // Simple downsampling: accumulation or skipping?
        // Better: Linear Interpolation or just simple ratio based skipping if high freq.
        // For 48->16, take every 3rd sample. For 44.1->16, we need interpolation.

        const ratio = sampleRate / this.targetSampleRate;

        // Simple linear interpolation resampling
        let offset = this.remainder;

        while (offset < inputLength) {
            const index = Math.floor(offset);
            const frac = offset - index;

            let sample = 0;
            if (index < inputLength - 1) {
                sample = inputChannel[index] * (1 - frac) + inputChannel[index + 1] * frac;
            } else {
                sample = inputChannel[index]; // Boundary case
            }

            // Add to buffer
            this.buffer[this.bufferIndex++] = sample;

            if (this.bufferIndex >= 512) { // Send 512-sample chunks (32ms at 16kHz)
                const chunk = this.buffer.slice(0, 512);

                // Send to main thread (which forwards to VAD worker)
                this.port.postMessage({
                    type: 'audioData',
                    data: chunk
                }, [chunk.buffer]);

                // Shift remaining
                this.buffer.copyWithin(0, 512, this.bufferIndex);
                this.bufferIndex -= 512;
            }

            offset += ratio;
        }

        this.remainder = offset - inputLength;

        return true;
    }
}

registerProcessor('audio-processor', AudioProcessor);
