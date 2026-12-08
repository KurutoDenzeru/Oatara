// Checks that the sherpa-onnx speaker diarization works with the downloaded
// models: two speakers must come out of the sample recording.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sherpa-onnx/c-api/c-api.h"

static float *read_wav(const char *path, int *count) {
  FILE *file = fopen(path, "rb");
  if (file == NULL) {
    return NULL;
  }
  unsigned char header[44];
  if (fread(header, 1, sizeof(header), file) != sizeof(header)) {
    fclose(file);
    return NULL;
  }
  fseek(file, 0, SEEK_END);
  long size = ftell(file);
  fseek(file, 44, SEEK_SET);
  long samples = (size - 44) / 2;
  float *data = (float *)malloc(sizeof(float) * samples);
  short *raw = (short *)malloc(sizeof(short) * samples);
  if (fread(raw, sizeof(short), samples, file) != (size_t)samples) {
    free(raw);
    free(data);
    fclose(file);
    return NULL;
  }
  fclose(file);
  for (long index = 0; index < samples; index++) {
    data[index] = raw[index] / 32768.0f;
  }
  free(raw);
  *count = (int)samples;
  return data;
}

int main(int argc, char **argv) {
  if (argc < 4) {
    fprintf(stderr, "usage: %s wav segmentation.onnx embedding.onnx\n", argv[0]);
    return 2;
  }
  int count = 0;
  float *samples = read_wav(argv[1], &count);
  if (samples == NULL) {
    fprintf(stderr, "cannot read %s\n", argv[1]);
    return 2;
  }

  SherpaOnnxOfflineSpeakerDiarizationConfig config;
  memset(&config, 0, sizeof(config));
  config.segmentation.pyannote.model = argv[2];
  config.segmentation.pyannote.window_shift_ratio = 0.1f;
  config.segmentation.num_threads = 2;
  config.segmentation.provider = "cpu";
  config.embedding.model = argv[3];
  config.embedding.num_threads = 2;
  config.embedding.provider = "cpu";
  config.clustering.num_clusters = -1;
  config.clustering.threshold = 0.5f;
  config.clustering.compute_confidence = 0;
  config.min_duration_on = 0.3f;
  config.min_duration_off = 0.5f;

  const SherpaOnnxOfflineSpeakerDiarization *diarizer =
      SherpaOnnxCreateOfflineSpeakerDiarization(&config);
  if (diarizer == NULL) {
    fprintf(stderr, "cannot create the diarizer\n");
    free(samples);
    return 1;
  }

  const SherpaOnnxOfflineSpeakerDiarizationResult *result =
      SherpaOnnxOfflineSpeakerDiarizationProcess(diarizer, samples, count);
  if (result == NULL) {
    fprintf(stderr, "diarization failed\n");
    SherpaOnnxDestroyOfflineSpeakerDiarization(diarizer);
    free(samples);
    return 1;
  }

  int32_t speakers = SherpaOnnxOfflineSpeakerDiarizationResultGetNumSpeakers(result);
  int32_t segments = SherpaOnnxOfflineSpeakerDiarizationResultGetNumSegments(result);
  printf("speakers %d segments %d\n", speakers, segments);

  const SherpaOnnxOfflineSpeakerDiarizationSegment *sorted =
      SherpaOnnxOfflineSpeakerDiarizationResultSortByStartTime(result);
  for (int32_t index = 0; index < segments; index++) {
    printf("  %.2f - %.2f speaker %d\n", sorted[index].start, sorted[index].end,
           sorted[index].speaker);
  }
  SherpaOnnxOfflineSpeakerDiarizationDestroySegment(sorted);
  SherpaOnnxOfflineSpeakerDiarizationDestroyResult(result);
  SherpaOnnxDestroyOfflineSpeakerDiarization(diarizer);
  free(samples);

  if (speakers < 2) {
    fprintf(stderr, "expected at least two speakers\n");
    return 1;
  }
  printf("diarization check passed\n");
  return 0;
}
