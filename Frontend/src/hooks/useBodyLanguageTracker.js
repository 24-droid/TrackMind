import { useEffect, useRef, useState, useCallback } from 'react';

const WASM_CDN_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const SAMPLE_INTERVAL_MS = 333; // ~3 FPS for low CPU/battery usage
const GAZE_THRESHOLD = 0.45;
const SMILE_THRESHOLD = 0.25;

function getBlendshapeScore(categories, name) {
  const match = categories?.find((c) => c.categoryName === name);
  return match ? match.score : 0;
}

export function useBodyLanguageTracker({ videoRef, enabled, isActive }) {
  const landmarkerRef = useRef(null);
  const intervalRef = useRef(null);
  const lastVideoTimeRef = useRef(-1);
  const wasLookingAtCameraRef = useRef(true);

  const statsRef = useRef({
    totalFrames: 0,
    faceDetectedFrames: 0,
    centeredFrames: 0,
    eyeContactFrames: 0,
    smileFrames: 0,
    lookAwayCount: 0,
  });

  const [status, setStatus] = useState('idle'); // 'idle' | 'loading' | 'active' | 'error'
  const [errorMessage, setErrorMessage] = useState(null);

  const reset = useCallback(() => {
    statsRef.current = {
      totalFrames: 0,
      faceDetectedFrames: 0,
      centeredFrames: 0,
      eyeContactFrames: 0,
      smileFrames: 0,
      lookAwayCount: 0,
    };
    wasLookingAtCameraRef.current = true;
    lastVideoTimeRef.current = -1;
  }, []);

  const getSummary = useCallback(() => {
    const s = statsRef.current;
    if (s.totalFrames === 0 || s.faceDetectedFrames === 0) {
      return null;
    }

    const toPercent = (count, total) =>
      total > 0 ? Math.round((count / total) * 100) : 0;

    return {
      eyeContactPercent: toPercent(s.eyeContactFrames, s.faceDetectedFrames),
      faceCenteredPercent: toPercent(s.centeredFrames, s.faceDetectedFrames),
      faceVisiblePercent: toPercent(s.faceDetectedFrames, s.totalFrames),
      smilePercent: toPercent(s.smileFrames, s.faceDetectedFrames),
      lookAwayCount: s.lookAwayCount,
      samplesAnalyzed: s.totalFrames,
    };
  }, []);

  useEffect(() => {
    if (!enabled || !isActive) {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
      if (!isActive && status === 'active') {
        setStatus('idle');
      }
      return;
    }

    let cancelled = false;

    const initAndTrack = async () => {
      try {
        setStatus('loading');
        setErrorMessage(null);

        if (!landmarkerRef.current) {
          const { FilesetResolver, FaceLandmarker } = await import('@mediapipe/tasks-vision');
          const vision = await FilesetResolver.forVisionTasks(WASM_CDN_URL);

          landmarkerRef.current = await FaceLandmarker.createFromOptions(vision, {
            baseOptions: {
              modelAssetPath: FACE_MODEL_URL,
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            outputFaceBlendshapes: true,
            numFaces: 1,
          });
        }

        if (cancelled) return;
        setStatus('active');

        intervalRef.current = setInterval(() => {
          const video = videoRef.current;
          const landmarker = landmarkerRef.current;
          if (!video || !landmarker || video.readyState < 2 || video.paused) {
            return;
          }

          if (video.currentTime === lastVideoTimeRef.current) {
            return;
          }
          lastVideoTimeRef.current = video.currentTime;

          let result;
          try {
            result = landmarker.detectForVideo(video, performance.now());
          } catch {
            return;
          }

          const s = statsRef.current;
          s.totalFrames += 1;

          const landmarks = result.faceLandmarks?.[0];
          if (!landmarks) {
            return;
          }

          s.faceDetectedFrames += 1;

          // Nose tip (#1) framing check
          const noseTip = landmarks[1];
          if (
            noseTip &&
            noseTip.x >= 0.25 &&
            noseTip.x <= 0.75 &&
            noseTip.y >= 0.2 &&
            noseTip.y <= 0.8
          ) {
            s.centeredFrames += 1;
          }

          // Blendshapes for gaze & smile
          const categories = result.faceBlendshapes?.[0]?.categories;
          if (categories) {
            const lookAwayScores = [
              getBlendshapeScore(categories, 'eyeLookOutLeft'),
              getBlendshapeScore(categories, 'eyeLookOutRight'),
              getBlendshapeScore(categories, 'eyeLookInLeft'),
              getBlendshapeScore(categories, 'eyeLookInRight'),
              getBlendshapeScore(categories, 'eyeLookUpLeft'),
              getBlendshapeScore(categories, 'eyeLookUpRight'),
              getBlendshapeScore(categories, 'eyeLookDownLeft'),
              getBlendshapeScore(categories, 'eyeLookDownRight'),
            ];

            const isLookingAtCamera = lookAwayScores.every((score) => score < GAZE_THRESHOLD);
            if (isLookingAtCamera) {
              s.eyeContactFrames += 1;
            } else if (wasLookingAtCameraRef.current) {
              s.lookAwayCount += 1;
            }
            wasLookingAtCameraRef.current = isLookingAtCamera;

            const smileScore =
              (getBlendshapeScore(categories, 'mouthSmileLeft') +
                getBlendshapeScore(categories, 'mouthSmileRight')) /
              2;
            if (smileScore > SMILE_THRESHOLD) {
              s.smileFrames += 1;
            }
          }
        }, SAMPLE_INTERVAL_MS);
      } catch (err) {
        if (!cancelled) {
          console.warn('MediaPipe Body Language tracker unavailable:', err?.message || err);
          setStatus('error');
          setErrorMessage('Body language insights unavailable on this device.');
        }
      }
    };

    initAndTrack();

    return () => {
      cancelled = true;
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
        intervalRef.current = null;
      }
    };
  }, [enabled, isActive, videoRef]);

  useEffect(() => {
    return () => {
      if (intervalRef.current) {
        clearInterval(intervalRef.current);
      }
      if (landmarkerRef.current) {
        landmarkerRef.current.close();
        landmarkerRef.current = null;
      }
    };
  }, []);

  return { status, errorMessage, getSummary, reset };
}
