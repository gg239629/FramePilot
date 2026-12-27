import { App } from "antd";
import { Pause, Play, Upload, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { TvcGraphNode } from "./tvcStore";
import styles from "./tvcCanvas.module.css";

/** 大文件存入浏览器本地数据库，画布只保存文件标识。 */
async function audioStore(id: string, file?: File): Promise<File | undefined> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("framepilot-audio", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const transaction = db.transaction("files", file ? "readwrite" : "readonly");
      const store = transaction.objectStore("files");
      const request = file ? store.put(file, id) : store.get(id);
      transaction.oncomplete = () => resolve(file ?? request.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export function CanvasAudio({ node, text, disabled, onChange }: {
  node: TvcGraphNode;
  text: string;
  disabled: boolean;
  onChange: (patch: Partial<TvcGraphNode>) => void;
}) {
  const { notification } = App.useApp();
  const [url, setUrl] = useState<string>();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [playing, setPlaying] = useState(false);
  const speech = useRef<SpeechSynthesisUtterance | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const engine = window.speechSynthesis;
    if (!engine) return;
    const load = () => setVoices(engine.getVoices().filter((item) => item.localService));
    load();
    engine.addEventListener("voiceschanged", load);
    return () => {
      engine.removeEventListener("voiceschanged", load);
      if (speech.current) engine.cancel();
    };
  }, []);
  useEffect(() => {
    if (!node.audioFile) return;
    let active = true;
    let objectUrl: string | undefined;
    setUrl(undefined);
    audioStore(node.audioFile.id).then((file) => {
      if (!active) return;
      if (!file) throw new Error();
      objectUrl = URL.createObjectURL(file);
      setUrl(objectUrl);
    }).catch(() => {
      if (active) notification.error({ title: "本机音频不可用，请重新导入" });
    });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [node.audioFile?.id, notification]);

  function speak() {
    const engine = window.speechSynthesis;
    if (!engine) return notification.warning({ title: "当前浏览器不支持语音朗读" });
    engine.cancel();
    if (playing) {
      setPlaying(false);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = voices.find((item) => item.voiceURI === node.model)
      ?? voices.find((item) => item.lang.startsWith("zh")) ?? voices[0];
    if (!voice) return notification.warning({ title: "请先安装系统语音包" });
    utterance.voice = voice;
    utterance.lang = voice.lang;
    speech.current = utterance;
    const finish = () => {
      if (speech.current !== utterance) return;
      speech.current = null;
      setPlaying(false);
    };
    utterance.onend = finish;
    utterance.onerror = finish;
    setPlaying(true);
    engine.speak(utterance);
  }

  return <>
    {node.audioFile && <div className={styles.audio}>
      {url ? <audio controls src={url} /> : node.audioFile.name}
      <button aria-label="移除音频" disabled={disabled} onClick={() => onChange({ audioFile: undefined })}><X size={15}/></button>
    </div>}
    <div className={styles.controls}>
      <input type="file" ref={fileInput} hidden accept="audio/*" onChange={async (event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (!file) return;
        const id = crypto.randomUUID();
        try {
          await audioStore(id, file);
          onChange({ audioFile: { id, name: file.name } });
        } catch {
          notification.error({ title: "保存音频失败，请检查本机存储空间" });
        }
      }}/>
      <button disabled={disabled} title="导入音频" onClick={() => fileInput.current?.click()}><Upload size={16}/></button>
      <select aria-label="朗读声音" value={node.model} disabled={disabled} onChange={(event) => onChange({ model: event.target.value })}>
        <option value="">本机语音</option>
        {voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name}</option>)}
      </select>
      <button className={styles.go} aria-label={playing ? "停止朗读" : "朗读"} disabled={!playing && !text.trim()} onClick={speak}>
        {playing ? <Pause size={16}/> : <Play size={16}/>}
      </button>
    </div>
  </>;
}
