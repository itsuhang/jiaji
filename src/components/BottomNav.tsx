import { useLocation } from "wouter";
import { recorderSession } from "../lib/audio/recorder";
import { finishRecordingAndSave } from "../lib/notes";
import { runPipeline } from "../lib/pipeline";
import { getSettings } from "../lib/settings";
import { Icon } from "./Icon";
import { toast } from "./Toast";

export function BottomNav() {
  const [location, navigate] = useLocation();

  const go = async (href: string) => {
    if (href === location) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (recorderSession.active) {
      const ok = window.confirm("正在录音。离开会停止并保存这段录音，继续吗？");
      if (!ok) return;
      try {
        const note = await finishRecordingAndSave({ templates: getSettings().defaultTemplates });
        if (note) {
          navigate(`/note/${note.id}`);
          void runPipeline(note.id);
        }
      } catch {
        toast("保存录音失败，请回到记录页停止录音。", "error");
      }
      return;
    }
    navigate(href);
  };

  return (
    <nav className="bottom-nav" aria-label="主导航">
      <button
        type="button"
        className={`nav-item${location === "/" ? " is-active" : ""}`}
        onClick={() => void go("/")}
        aria-current={location === "/" ? "page" : undefined}
      >
        <Icon name="notebook" size={22} />
        <span>纪要</span>
      </button>
      <button
        type="button"
        className={`nav-item nav-record${location === "/record" ? " is-active" : ""}`}
        onClick={() => void go("/record")}
        aria-current={location === "/record" ? "page" : undefined}
      >
        <span className="nav-record-btn">
          <Icon name="mic" size={24} />
        </span>
        <span>记录</span>
      </button>
      <button
        type="button"
        className={`nav-item${location === "/settings" ? " is-active" : ""}`}
        onClick={() => void go("/settings")}
        aria-current={location === "/settings" ? "page" : undefined}
      >
        <Icon name="sliders" size={22} />
        <span>设置</span>
      </button>
    </nav>
  );
}
