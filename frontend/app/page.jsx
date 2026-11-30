"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, Folders, MessagesSquare, Settings2 } from "lucide-react";
import Chat from "./chat";
import { Button } from "./components";
import { defaultModels } from "./data";
import Knowledge from "./knowledge";
import Projects from "./projects";
import Settings, { validRoles } from "./settings";

const sections = [
  ["git", "Проекты", Folders],
  ["docs", "База знаний", BookOpen],
  ["chat", "Чат", MessagesSquare],
];
const modelStorageKey = "engineering-workspace.models";

export default function Workspace() {
  const [page, setPage] = useState("git"),
    [menu, setMenu] = useState(false);
  const [profile, setProfile] = useState(false),
    [settings, setSettings] = useState(false);
  const [models, setModels] = useState(defaultModels),
    [status, setStatus] = useState("");
  const avatar = useRef(null),
    profileMenu = useRef(null);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(modelStorageKey));
      if (validRoles(saved)) setModels(saved);
    } catch {}
  }, []);
  useEffect(() => {
    if (!profile) return;
    const outside = (e) => {
      if (!profileMenu.current?.contains(e.target)) setProfile(false);
    };
    const escape = (e) => {
      if (e.key === "Escape") {
        setProfile(false);
        avatar.current?.focus();
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [profile]);
  function navigate(p) {
    setPage(p);
    setMenu(false);
    setProfile(false);
  }
  function closeSettings() {
    setSettings(false);
    avatar.current?.focus();
  }
  function saveModels(roles) {
    setModels(roles);
    let message = "Настройки моделей сохранены.";
    try {
      localStorage.setItem(modelStorageKey, JSON.stringify(roles));
    } catch {
      message = "Настройки применены в этой вкладке.";
    }
    setStatus(message);
    closeSettings();
  }
  const section = { menu, setMenu };
  return (
    <div
      id="eng-workbench"
      onClick={() => {
        if (status) setStatus("");
      }}
    >
      <div className="frame">
        <nav className="rail" aria-label="Разделы рабочего пространства">
          <div className="logo" aria-label="AI Engineering Workspace">
            /w
          </div>
          {sections.map(([id, label, Icon]) => (
            <Button
              key={id}
              className="railbtn"
              icon={Icon}
              aria-current={page === id ? "page" : undefined}
              onClick={() => navigate(id)}
            >
              {label}
            </Button>
          ))}
          <div className="profilewrap" ref={profileMenu}>
            <button
              type="button"
              className="avatar"
              ref={avatar}
              aria-label="Меню профиля"
              aria-expanded={profile}
              onClick={() => setProfile(!profile)}
            >
              Ю
            </button>
            {profile && (
              <div className="pop">
                <Button
                  className="contextbtn"
                  icon={Settings2}
                  onClick={() => {
                    setProfile(false);
                    setSettings(true);
                  }}
                >
                  Настройки
                </Button>
              </div>
            )}
          </div>
        </nav>
        <Projects {...section} active={page === "git"} />
        <Knowledge {...section} active={page === "docs"} />
        <Chat {...section} active={page === "chat"} />
        {settings && <Settings models={models} onSave={saveModels} onClose={closeSettings} />}
        {status && (
          <div className="settings-status notice" role="status">
            {status}
          </div>
        )}
      </div>
    </div>
  );
}
