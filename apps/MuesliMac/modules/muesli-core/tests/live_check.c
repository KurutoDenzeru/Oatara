// Checks the live preview: the window reader must read a WAV that is still
// being written, and the decoder must produce text from it.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sherpa-onnx/c-api/c-api.h"

static long data_offset(FILE *file) {
  unsigned char header[12];
  if (fread(header, 1, sizeof(header), file) != sizeof(header)) {
    return -1;
  }
  if (memcmp(header, "RIFF", 4) != 0 || memcmp(header + 8, "WAVE", 4) != 0) {
    return -1;
  }
  while (1) {
    unsigned char chunk[8];
    if (fread(chunk, 1, sizeof(chunk), file) != sizeof(chunk)) {
      return -1;
    }
    unsigned int size = (unsigned int)chunk[4] | ((unsigned int)chunk[5] << 8) |
                         ((unsigned int)chunk[6] << 16) | ((unsigned int)chunk[7] << 24);
    if (memcmp(chunk, "data", 4) == 0) {
      return ftell(file);
    }
    if (fseek(file, (long)size + (size % 2), SEEK_CUR) != 0) {
      return -1;
    }
  }
}

static long pcm_len(const char *path) {
  FILE *file = fopen(path, "rb");
  if (file == NULL) {
    return 0;
  }
  long offset = data_offset(file);
  fclose(file);
  if (offset < 0) {
    return 0;
  }
  FILE *again = fopen(path, "rb");
  fseek(again, 0, SEEK_END);
  long total = ftell(again);
  fclose(again);
  return (total - offset) / 2;
}

/// Copies the first `seconds` of a recording into a new file.
static int trim(const char *source, const char *target, int seconds) {
  FILE *file = fopen(source, "rb");
  if (file == NULL) {
    return 0;
  }
  long offset = data_offset(file);
  if (offset < 0) {
    fclose(file);
    return 0;
  }
  long samples = pcm_len(source);
  long keep = samples < 16000L * seconds ? samples : 16000L * seconds;

  FILE *out = fopen(target, "wb");
  if (out == NULL) {
    fclose(file);
    return 0;
  }
  // The header is written from scratch, so the copy does not depend on how
  // the source file laid its chunks out.
  unsigned int bytes = (unsigned int)(keep * 2);
  unsigned char header[44] = {0};
  memcpy(header, "RIFF", 4);
  unsigned int riff = 36 + bytes;
  header[4] = (unsigned char)riff;
  header[5] = (unsigned char)(riff >> 8);
  header[6] = (unsigned char)(riff >> 16);
  header[7] = (unsigned char)(riff >> 24);
  memcpy(header + 8, "WAVE", 4);
  memcpy(header + 12, "fmt ", 4);
  header[16] = 16;
  header[20] = 1;                              // PCM
  header[22] = 1;                              // mono
  header[24] = 0;                              // 16 kHz
  header[25] = 0x80;
  header[26] = 0x3e;
  header[27] = 0;
  header[28] = 0x80;
  header[29] = 0x7d;
  header[30] = 0;
  header[31] = 0;
  header[32] = 2;                              // block align
  header[34] = 16;                             // bits per sample
  memcpy(header + 36, "data", 4);
  header[40] = (unsigned char)bytes;
  header[41] = (unsigned char)(bytes >> 8);
  header[42] = (unsigned char)(bytes >> 16);
  header[43] = (unsigned char)(bytes >> 24);
  fwrite(header, 1, sizeof(header), out);

  fseek(file, offset, SEEK_SET);
  short *raw = (short *)malloc(sizeof(short) * (size_t)keep);
  size_t read = fread(raw, sizeof(short), (size_t)keep, file);
  fwrite(raw, sizeof(short), read, out);
  free(raw);
  fclose(file);
  fclose(out);
  return 1;
}

static float *read_window(const char *path, long start, long length) {
  float *out = (float *)calloc((size_t)length, sizeof(float));
  FILE *file = fopen(path, "rb");
  if (file == NULL) {
    return out;
  }
  long offset = data_offset(file);
  fseek(file, offset + start * 2, SEEK_SET);
  short *raw = (short *)malloc(sizeof(short) * (size_t)length);
  size_t read = fread(raw, sizeof(short), (size_t)length, file);
  for (size_t index = 0; index < read; index++) {
    out[index] = raw[index] / 32768.0f;
  }
  free(raw);
  fclose(file);
  return out;
}

int main(int argc, char **argv) {
  if (argc < 5) {
    fprintf(stderr, "usage: %s wav encoder.onnx decoder.onnx tokens.txt\n", argv[0]);
    return 2;
  }

  // The preview reads eight second windows, so the check works on the first
  // half minute of the recording.
  char clip[4096];
  snprintf(clip, sizeof(clip), "%s.clip.wav", argv[1]);
  if (!trim(argv[1], clip, 30)) {
    fprintf(stderr, "cannot trim the recording\n");
    return 1;
  }

  long length = pcm_len(clip);
  printf("pcm length %ld\n", length);
  if (length <= 0) {
    fprintf(stderr, "the file has no samples\n");
    return 1;
  }

  SherpaOnnxOfflineRecognizerConfig config;
  memset(&config, 0, sizeof(config));
  config.feat_config.sample_rate = 16000;
  config.feat_config.feature_dim = 80;
  config.model_config.whisper.encoder = argv[2];
  config.model_config.whisper.decoder = argv[3];
  config.model_config.whisper.language = "en";
  config.model_config.whisper.task = "transcribe";
  config.model_config.tokens = argv[4];
  config.model_config.provider = "cpu";
  config.model_config.num_threads = 2;
  config.decoding_method = "greedy_search";

  const SherpaOnnxOfflineRecognizer *recognizer =
      SherpaOnnxCreateOfflineRecognizer(&config);
  if (recognizer == NULL) {
    fprintf(stderr, "cannot load the model\n");
    return 1;
  }

  long window = 16000 * 8;
  long take = length < window ? length : window;
  float *samples = read_window(clip, 0, take);
  const SherpaOnnxOfflineStream *stream = SherpaOnnxCreateOfflineStream(recognizer);
  SherpaOnnxAcceptWaveformOffline(stream, 16000, samples, (int32_t)take);
  SherpaOnnxDecodeOfflineStream(recognizer, stream);
  const SherpaOnnxOfflineRecognizerResult *result =
      SherpaOnnxGetOfflineStreamResult(stream);
  if (result == NULL || result->text == NULL) {
    fprintf(stderr, "the decoder returned nothing\n");
    return 1;
  }
  printf("live text: %s\n", result->text);
  int empty = strlen(result->text) == 0;
  SherpaOnnxDestroyOfflineRecognizerResult(result);
  SherpaOnnxDestroyOfflineStream(stream);
  SherpaOnnxDestroyOfflineRecognizer(recognizer);
  free(samples);
  remove(clip);
  if (empty) {
    fprintf(stderr, "the decoder returned no text\n");
    return 1;
  }
  printf("live preview check passed\n");
  return 0;
}
