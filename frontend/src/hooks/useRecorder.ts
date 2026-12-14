import { useCallback, useEffect, useRef } from "react";

type Capture = {
  stream?: MediaStream;
  recorder?: MediaRecorder;
  timeout?: number;
  finished: boolean;
};

function release(job: Capture) {
  window.clearTimeout(job.timeout);
  job.stream?.getTracks().forEach(track => track.stop());
  job.stream = undefined;
}

/** Stopping submits once. Cancelling (including unmount) invalidates pending permissions and discards audio. */
export default function useRecorder() {
  const current = useRef<Capture | null>(null);
  const cancel = useCallback(() => {
    const job = current.current;
    if (!job) return;
    current.current = null;
    if (job.recorder && job.recorder.state !== "inactive") job.recorder.stop();
    release(job);
  }, []);
  useEffect(() => cancel, [cancel]);

  const finish = useCallback(() => {
    const job = current.current;
    if (!job || job.finished) return;
    if (!job.recorder) { cancel(); return; }
    job.finished = true;
    window.clearTimeout(job.timeout);
    if (job.recorder.state !== "inactive") job.recorder.stop();
  }, [cancel]);

  const begin = useCallback(async (options: {
    seconds: number;
    ready: (stream: MediaStream) => void;
    done: (blob: Blob) => void;
    failed: () => void;
  }) => {
    if (current.current) return;
    const job: Capture = {finished:false};
    current.current = job;
    const fail = () => {
      if (current.current !== job) return;
      cancel();
      options.failed();
    };
    try {
      job.stream = await navigator.mediaDevices.getUserMedia({audio:{
        echoCancellation:true,noiseSuppression:true,autoGainControl:true
      }});
      if (current.current !== job) { release(job); return; }
      const mimeType=["audio/mp4","audio/webm;codecs=opus","audio/webm","audio/ogg;codecs=opus"]
        .find(value=>MediaRecorder.isTypeSupported?.(value));
      const recorder = mimeType?new MediaRecorder(job.stream,{mimeType}):new MediaRecorder(job.stream);
      job.recorder = recorder;
      const chunks: Blob[] = [];
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = fail;
      recorder.onstop = () => {
        if (current.current !== job) return;
        if (!job.finished) { fail(); return; }
        current.current = null;
        release(job);
        if(!chunks.length){options.failed();return}
        options.done(new Blob(chunks, {type:chunks[0].type || recorder.mimeType || "audio/webm"}));
      };
      if(recorder.mimeType.includes("mp4"))recorder.start();
      else recorder.start(250);
      job.timeout = window.setTimeout(finish, options.seconds * 1000);
      options.ready(job.stream);
    } catch { fail(); }
  }, [cancel, finish]);
  return {begin, finish, cancel};
}
