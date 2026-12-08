#import <AVFoundation/AVFoundation.h>
#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>

#if __has_include(<sherpa-onnx/c-api/c-api.h>)
#import <sherpa-onnx/c-api/c-api.h>
#define MUESLI_HAS_SHERPA 1
#else
#define MUESLI_HAS_SHERPA 0
#endif

static const int32_t kSampleRate = 16000;
/// Meetings are decoded in 30 second chunks so memory stays flat.
static const int32_t kChunkSeconds = 30;
/// Chunks overlap so a word split at a seam is heard twice instead of lost.
static const int32_t kOverlapSeconds = 2;
/// A pause longer than this starts a new transcript segment.
static const int64_t kSegmentGapMs = 700;
/// Hard cap so one speaker turn does not swallow the meeting.
static const int64_t kSegmentMaxMs = 15000;

static NSString *MuesliDataDir(void) {
  NSArray *paths = NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,
                                                       NSUserDomainMask, YES);
  return [paths.firstObject stringByAppendingPathComponent:@"com.muesli.app"];
}

/// Decodes any WAV the recorder wrote into the 16 kHz mono floats Whisper wants.
static NSData *MuesliLoadSamples(NSString *path, NSError **error) {
  NSURL *url = [NSURL fileURLWithPath:path];
  AVAudioFile *file = [[AVAudioFile alloc] initForReading:url error:error];
  if (file == nil) {
    return nil;
  }
  AVAudioFormat *target = [[AVAudioFormat alloc]
      initWithCommonFormat:AVAudioPCMFormatFloat32
                sampleRate:kSampleRate
                  channels:1
               interleaved:NO];
  AVAudioConverter *converter =
      [[AVAudioConverter alloc] initFromFormat:file.processingFormat toFormat:target];
  if (converter == nil) {
    if (error != NULL) {
      *error = [NSError errorWithDomain:@"muesli.transcriber"
                                   code:1
                               userInfo:@{
                                 NSLocalizedDescriptionKey : @"Cannot convert the audio format"
                               }];
    }
    return nil;
  }

  AVAudioFrameCount frames = (AVAudioFrameCount)file.length;
  AVAudioPCMBuffer *input =
      [[AVAudioPCMBuffer alloc] initWithPCMFormat:file.processingFormat frameCapacity:frames];
  if (![file readIntoBuffer:input error:error]) {
    return nil;
  }

  double ratio = (double)kSampleRate / file.processingFormat.sampleRate;
  AVAudioFrameCount capacity = (AVAudioFrameCount)(file.length * ratio + 16);
  AVAudioPCMBuffer *output =
      [[AVAudioPCMBuffer alloc] initWithPCMFormat:target frameCapacity:capacity];
  __block BOOL consumed = NO;
  NSError *convertError = nil;
  AVAudioConverterOutputStatus status = [converter
      convertToBuffer:output
                error:&convertError
      withInputFromBlock:^AVAudioBuffer *(AVAudioPacketCount count,
                                          AVAudioConverterInputStatus *outStatus) {
        if (consumed) {
          *outStatus = AVAudioConverterInputStatus_EndOfStream;
          return nil;
        }
        consumed = YES;
        *outStatus = AVAudioConverterInputStatus_HaveData;
        return input;
      }];
  if (status == AVAudioConverterOutputStatus_Error || output.frameLength == 0) {
    if (error != NULL) {
      *error = convertError ?: [NSError errorWithDomain:@"muesli.transcriber"
                                                   code:2
                                               userInfo:@{
                                                 NSLocalizedDescriptionKey :
                                                     @"Audio conversion produced no samples"
                                               }];
    }
    return nil;
  }
  return [NSData dataWithBytes:output.floatChannelData[0]
                        length:output.frameLength * sizeof(float)];
}

#if MUESLI_HAS_SHERPA

/// One decoded word with its place on the timeline.
@interface MuesliToken : NSObject
@property(nonatomic, copy) NSString *text;
@property(nonatomic, assign) int64_t startMs;
@property(nonatomic, assign) int64_t endMs;
@end

@implementation MuesliToken
@end

/// One transcript segment: a run of words that belongs together.
@interface MuesliSegment : NSObject
@property(nonatomic, assign) int64_t startMs;
@property(nonatomic, assign) int64_t endMs;
@property(nonatomic, copy) NSString *text;
@end

@implementation MuesliSegment
@end

static NSString *MuesliModelRoot(void) {
  return [MuesliDataDir() stringByAppendingPathComponent:@"models/whisper-small"];
}

/// Finds the first file whose name contains the role word, so the int8 and
/// the full precision models both work.
static NSString *MuesliFindModel(NSString *role, NSArray<NSString *> *fallbacks) {
  NSFileManager *files = [NSFileManager defaultManager];
  NSString *root = MuesliModelRoot();
  NSArray *entries = [files contentsOfDirectoryAtPath:root error:nil];
  for (NSString *entry in [entries sortedArrayUsingSelector:@selector(compare:)]) {
    if ([entry.pathExtension.lowercaseString isEqualToString:@"onnx"] &&
        [entry.lowercaseString containsString:role]) {
      return [root stringByAppendingPathComponent:entry];
    }
  }
  for (NSString *name in fallbacks) {
    NSString *candidate = [root stringByAppendingPathComponent:name];
    if ([files fileExistsAtPath:candidate]) {
      return candidate;
    }
  }
  return nil;
}

/// Group model tokens into readable segments.
static NSArray<MuesliSegment *> *MuesliGroupTokens(NSArray<MuesliToken *> *tokens) {
  NSMutableArray<MuesliSegment *> *segments = [NSMutableArray array];
  NSMutableString *current = [NSMutableString string];
  int64_t startMs = 0;
  int64_t lastMs = 0;

  for (MuesliToken *token in tokens) {
    if (current.length == 0) {
      startMs = token.startMs;
    } else if (token.startMs - lastMs > kSegmentGapMs) {
      NSString *trimmed =
          [current stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
      if (trimmed.length > 0) {
        MuesliSegment *segment = [MuesliSegment new];
        segment.startMs = startMs;
        segment.endMs = lastMs > startMs ? lastMs : startMs;
        segment.text = trimmed;
        [segments addObject:segment];
      }
      [current setString:@""];
      startMs = token.startMs;
    }

    [current appendString:token.text];
    lastMs = token.endMs > token.startMs ? token.endMs : token.startMs;

    NSString *tail = [token.text stringByTrimmingCharactersInSet:
                                  NSCharacterSet.whitespaceAndNewlineCharacterSet];
    unichar last = tail.length > 0 ? [tail characterAtIndex:tail.length - 1] : 0;
    BOOL endsSentence = last == '.' || last == '!' || last == '?' || last == ';' || last == ':' ||
                        last == 0x3002 || last == 0xFF01 || last == 0xFF1F || last == 0xFF1B;
    BOOL tooLong = lastMs - startMs >= kSegmentMaxMs;

    if (endsSentence || tooLong) {
      NSString *trimmed =
          [current stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
      if (trimmed.length > 0) {
        MuesliSegment *segment = [MuesliSegment new];
        segment.startMs = startMs;
        segment.endMs = lastMs > startMs ? lastMs : startMs;
        segment.text = trimmed;
        [segments addObject:segment];
      }
      [current setString:@""];
    }
  }

  NSString *trimmed =
      [current stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
  if (trimmed.length > 0) {
    MuesliSegment *segment = [MuesliSegment new];
    segment.startMs = startMs;
    segment.endMs = lastMs > startMs ? lastMs : startMs;
    segment.text = trimmed;
    [segments addObject:segment];
  }
  return segments;
}

static NSString *MuesliNormalizeWord(NSString *word) {
  NSMutableString *out = [NSMutableString string];
  NSCharacterSet *alnum = [NSCharacterSet alphanumericCharacterSet];
  for (NSUInteger index = 0; index < word.length; index++) {
    unichar c = [word characterAtIndex:index];
    if ([alnum characterIsMember:c]) {
      [out appendString:[NSString stringWithFormat:@"%C", (char)tolower(c)]];
    }
  }
  return out;
}

/// Words at the start of `next` that repeat the end of `previous`.
static NSUInteger MuesliLeadingOverlap(NSString *previous, NSString *next) {
  NSArray *prevWords = [previous componentsSeparatedByCharactersInSet:
                                          NSCharacterSet.whitespaceCharacterSet];
  NSArray *nextWords = [next componentsSeparatedByCharactersInSet:
                                          NSCharacterSet.whitespaceCharacterSet];
  NSMutableArray *prev = [NSMutableArray array];
  for (NSString *word in prevWords) {
    NSString *normal = MuesliNormalizeWord(word);
    if (normal.length > 0) {
      [prev addObject:normal];
    }
  }
  NSMutableArray *nextNorm = [NSMutableArray array];
  for (NSString *word in nextWords) {
    NSString *normal = MuesliNormalizeWord(word);
    if (normal.length > 0) {
      [nextNorm addObject:normal];
    }
  }
  NSUInteger limit = MIN(MIN(prev.count, nextNorm.count), (NSUInteger)12);
  NSUInteger overlap = 0;
  for (NSUInteger count = 1; count <= limit; count++) {
    NSArray *tail = [prev subarrayWithRange:NSMakeRange(prev.count - count, count)];
    NSArray *head = [nextNorm subarrayWithRange:NSMakeRange(0, count)];
    if ([tail isEqualToArray:head]) {
      overlap = count;
    }
  }
  return overlap;
}

/// Chunks overlap, so the model hears the seam twice. Remove the second copy.
static NSArray<MuesliSegment *> *MuesliDedupeSeams(NSArray<MuesliSegment *> *segments) {
  NSMutableArray<MuesliSegment *> *out = [NSMutableArray array];
  for (MuesliSegment *segment in segments) {
    if (segment.text.length == 0) {
      continue;
    }
    MuesliSegment *last = out.lastObject;
    if (last == nil) {
      [out addObject:segment];
      continue;
    }
    NSUInteger overlap = MuesliLeadingOverlap(last.text, segment.text);
    if (overlap == 0) {
      [out addObject:segment];
      continue;
    }
    NSArray *words = [segment.text componentsSeparatedByCharactersInSet:
                                                  NSCharacterSet.whitespaceCharacterSet];
    NSMutableArray *kept = [NSMutableArray array];
    NSUInteger skipped = 0;
    for (NSString *word in words) {
      if (skipped < overlap && MuesliNormalizeWord(word).length > 0) {
        skipped++;
        continue;
      }
      [kept addObject:word];
    }
    NSString *trimmed =
        [[kept componentsJoinedByString:@" "] stringByTrimmingCharactersInSet:
                                          NSCharacterSet.whitespaceAndNewlineCharacterSet];
    if (trimmed.length == 0) {
      continue;
    }
    segment.text = trimmed;
    [out addObject:segment];
  }
  return out;
}

/// Runs the offline Whisper model that ships in the app data folder.
static NSArray<MuesliSegment *> *MuesliTranscribeSamples(NSData *samples,
                                                          NSString *language,
                                                          NSError **error) {
  NSFileManager *files = [NSFileManager defaultManager];
  NSString *root = MuesliModelRoot();
  NSString *encoder = MuesliFindModel(@"encoder", @[ @"small-encoder.int8.onnx" ]);
  NSString *decoder = MuesliFindModel(@"decoder", @[ @"small-decoder.int8.onnx" ]);
  NSString *tokens = [root stringByAppendingPathComponent:@"small-tokens.txt"];
  if (encoder == nil || decoder == nil || ![files fileExistsAtPath:tokens]) {
    if (error != NULL) {
      *error = [NSError errorWithDomain:@"muesli.transcriber"
                                   code:3
                               userInfo:@{
                                 NSLocalizedDescriptionKey :
                                     @"Install a speech model in Settings first"
                               }];
    }
    return nil;
  }

  SherpaOnnxOfflineRecognizerConfig config;
  memset(&config, 0, sizeof(config));
  config.feat_config.sample_rate = kSampleRate;
  config.feat_config.feature_dim = 80;
  config.model_config.whisper.encoder = encoder.UTF8String;
  config.model_config.whisper.decoder = decoder.UTF8String;
  config.model_config.whisper.language = language.UTF8String;
  config.model_config.whisper.task = "transcribe";
  config.model_config.whisper.enable_token_timestamps = 1;
  config.model_config.tokens = tokens.UTF8String;
  config.model_config.provider = "cpu";
  config.model_config.num_threads = 2;
  config.decoding_method = "greedy_search";

  const SherpaOnnxOfflineRecognizer *recognizer =
      SherpaOnnxCreateOfflineRecognizer(&config);
  if (recognizer == NULL) {
    if (error != NULL) {
      *error = [NSError errorWithDomain:@"muesli.transcriber"
                                   code:4
                               userInfo:@{
                                 NSLocalizedDescriptionKey : @"The speech model failed to load"
                               }];
    }
    return nil;
  }

  const float *samplesArray = (const float *)samples.bytes;
  int32_t sampleCount = (int32_t)(samples.length / sizeof(float));
  int32_t chunkLen = kSampleRate * kChunkSeconds;
  int32_t stride = chunkLen - kSampleRate * kOverlapSeconds;

  NSMutableArray<MuesliSegment *> *segments = [NSMutableArray array];
  int32_t start = 0;
  while (start < sampleCount) {
    int32_t end = MIN(start + chunkLen, sampleCount);
    const SherpaOnnxOfflineStream *stream = SherpaOnnxCreateOfflineStream(recognizer);
    SherpaOnnxAcceptWaveformOffline(stream, kSampleRate, samplesArray + start, end - start);
    SherpaOnnxDecodeOfflineStream(recognizer, stream);
    const SherpaOnnxOfflineRecognizerResult *result =
        SherpaOnnxGetOfflineStreamResult(stream);
    if (result != NULL) {
      int64_t offsetMs = (int64_t)start * 1000 / kSampleRate;
      int64_t chunkMs = (int64_t)(end - start) * 1000 / kSampleRate;
      NSMutableArray<MuesliToken *> *tokens = [NSMutableArray array];
      if (result->timestamps != NULL && result->tokens_arr != NULL && result->count > 0) {
        for (int32_t index = 0; index < result->count; index++) {
          const char *tokenText = result->tokens_arr[index];
          if (tokenText == NULL) {
            continue;
          }
          MuesliToken *token = [MuesliToken new];
          token.text = [NSString stringWithUTF8String:tokenText];
          token.startMs = offsetMs + (int64_t)(MAX(result->timestamps[index], 0.0f) * 1000.0f);
          token.endMs = token.startMs + 40;
          [tokens addObject:token];
        }
      } else if (result->text != NULL) {
        NSString *text = [NSString stringWithUTF8String:result->text];
        text = [text stringByTrimmingCharactersInSet:NSCharacterSet.whitespaceAndNewlineCharacterSet];
        if (text.length > 0) {
          MuesliToken *token = [MuesliToken new];
          token.text = text;
          token.startMs = offsetMs;
          token.endMs = offsetMs + chunkMs;
          [tokens addObject:token];
        }
      }
      if (tokens.count > 0) {
        [segments addObjectsFromArray:MuesliGroupTokens(tokens)];
      }
      SherpaOnnxDestroyOfflineRecognizerResult(result);
    }
    SherpaOnnxDestroyOfflineStream(stream);
    if (end >= sampleCount) {
      break;
    }
    start += stride;
  }

  SherpaOnnxDestroyOfflineRecognizer(recognizer);
  return MuesliDedupeSeams(segments);
}
#endif

#if MUESLI_HAS_SHERPA
/// One speaker turn: who spoke and when.
@interface MuesliTurn : NSObject
@property(nonatomic, assign) int64_t startMs;
@property(nonatomic, assign) int64_t endMs;
@property(nonatomic, assign) int32_t speaker;
@end

@implementation MuesliTurn
@end

/// Names the speakers in one recording.
///
/// The models are the same two the Rust app used: a pyannote segmentation
/// model and a speaker embedding model, both under `models/diarization`.
static NSArray<MuesliTurn *> *MuesliDiarizeSamples(NSData *samples, NSError **error) {
  NSString *root = [MuesliDataDir() stringByAppendingPathComponent:@"models/diarization"];
  NSString *segmentation = [root stringByAppendingPathComponent:@"segmentation.onnx"];
  NSString *embedding = [root stringByAppendingPathComponent:@"embedding.onnx"];
  NSFileManager *files = [NSFileManager defaultManager];
  if (![files fileExistsAtPath:segmentation] || ![files fileExistsAtPath:embedding]) {
    if (error != NULL) {
      *error = [NSError errorWithDomain:@"muesli.transcriber"
                                   code:5
                               userInfo:@{
                                 NSLocalizedDescriptionKey :
                                     @"The speaker models are not installed yet"
                               }];
    }
    return nil;
  }

  SherpaOnnxOfflineSpeakerDiarizationConfig config;
  memset(&config, 0, sizeof(config));
  config.segmentation.pyannote.model = segmentation.UTF8String;
  config.segmentation.pyannote.window_shift_ratio = 0.1f;
  config.segmentation.num_threads = 2;
  config.segmentation.provider = "cpu";
  config.embedding.model = embedding.UTF8String;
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
    if (error != NULL) {
      *error = [NSError errorWithDomain:@"muesli.transcriber"
                                   code:6
                               userInfo:@{
                                 NSLocalizedDescriptionKey : @"The speaker models failed to load"
                               }];
    }
    return nil;
  }

  const float *samplesArray = (const float *)samples.bytes;
  int32_t sampleCount = (int32_t)(samples.length / sizeof(float));
  const SherpaOnnxOfflineSpeakerDiarizationResult *result =
      SherpaOnnxOfflineSpeakerDiarizationProcess(diarizer, samplesArray, sampleCount);
  if (result == NULL) {
    SherpaOnnxDestroyOfflineSpeakerDiarization(diarizer);
    if (error != NULL) {
      *error = [NSError errorWithDomain:@"muesli.transcriber"
                                   code:7
                               userInfo:@{
                                 NSLocalizedDescriptionKey : @"Speaker detection failed"
                               }];
    }
    return nil;
  }

  int32_t segmentCount = SherpaOnnxOfflineSpeakerDiarizationResultGetNumSegments(result);
  const SherpaOnnxOfflineSpeakerDiarizationSegment *sorted =
      SherpaOnnxOfflineSpeakerDiarizationResultSortByStartTime(result);
  NSMutableArray<MuesliTurn *> *turns = [NSMutableArray array];
  for (int32_t index = 0; index < segmentCount; index++) {
    MuesliTurn *turn = [MuesliTurn new];
    turn.startMs = (int64_t)(sorted[index].start * 1000.0f);
    turn.endMs = (int64_t)(sorted[index].end * 1000.0f);
    turn.speaker = sorted[index].speaker;
    [turns addObject:turn];
  }
  if (sorted != NULL) {
    SherpaOnnxOfflineSpeakerDiarizationDestroySegment(sorted);
  }
  SherpaOnnxOfflineSpeakerDiarizationDestroyResult(result);
  SherpaOnnxDestroyOfflineSpeakerDiarization(diarizer);
  return turns;
}
#endif

@interface MuesliTranscriber : NSObject <RCTBridgeModule>
@end

@implementation MuesliTranscriber

RCT_EXPORT_MODULE();

+ (BOOL)requiresMainQueueSetup {
  return NO;
}

RCT_REMAP_METHOD(transcribeFile,
                 transcribeFile:(NSString *)path
                 language:(NSString *)language
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject) {
#if MUESLI_HAS_SHERPA
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSError *error = nil;
    NSData *samples = MuesliLoadSamples(path, &error);
    if (samples == nil) {
      reject(@"transcribe_audio", error.localizedDescription, error);
      return;
    }
    NSArray<MuesliSegment *> *segments = MuesliTranscribeSamples(samples, language, &error);
    if (segments == nil) {
      reject(@"transcribe_model", error.localizedDescription, error);
      return;
    }
    NSMutableArray *payload = [NSMutableArray array];
    for (MuesliSegment *segment in segments) {
      [payload addObject:@{
        @"start_ms" : @(segment.startMs),
        @"end_ms" : @(segment.endMs),
        @"text" : segment.text,
      }];
    }
    resolve(@{ @"segments" : payload });
  });
#else
  reject(@"sherpa_missing", @"sherpa-onnx is not vendored in this build", nil);
#endif
}

RCT_REMAP_METHOD(diarizeFile,
                 diarizeFile:(NSString *)path
                 resolver:(RCTPromiseResolveBlock)resolve
                 rejecter:(RCTPromiseRejectBlock)reject) {
#if MUESLI_HAS_SHERPA
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
    NSError *error = nil;
    NSData *samples = MuesliLoadSamples(path, &error);
    if (samples == nil) {
      reject(@"diarize_audio", error.localizedDescription, error);
      return;
    }
    NSArray<MuesliTurn *> *turns = MuesliDiarizeSamples(samples, &error);
    if (turns == nil) {
      reject(@"diarize_model", error.localizedDescription, error);
      return;
    }
    NSMutableArray *payload = [NSMutableArray array];
    for (MuesliTurn *turn in turns) {
      [payload addObject:@{
        @"start_ms" : @(turn.startMs),
        @"end_ms" : @(turn.endMs),
        @"speaker" : @(turn.speaker),
      }];
    }
    resolve(@{ @"turns" : payload });
  });
#else
  reject(@"sherpa_missing", @"sherpa-onnx is not vendored in this build", nil);
#endif
}

@end
