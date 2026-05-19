import { useState, useEffect, useRef, useCallback } from "react";
import axios from "axios";
import AccessGate from "./AccessGate";

// ══════════════════════════════════════════════════════════════════════════════
// ICON SYSTEM
// ══════════════════════════════════════════════════════════════════════════════

const Icon = ({ d, size = 18, stroke = "currentColor", fill = "none", strokeWidth = 1.8 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke={stroke} 
       strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
    {Array.isArray(d) ? d.map((path, i) => <path key={i} d={path} />) : <path d={d} />}
  </svg>
);

const ICONS = {
  pdf: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8",
  txt: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M12 18v-6 M9 15l3-3 3 3",
  xlsx: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h8 M8 9h2",
  docx: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M16 13H8 M16 17H8 M10 9H8",
  img: "M21 15l-5-5L5 21 M3 3l18 18 M21 3l-9.5 9.5 M3 21l6-6",
  lock: "M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2z M7 11V7a5 5 0 0 1 10 0v4",
  shield: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z",
  eye: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z",
  close: "M18 6L6 18 M6 6l12 12",
  chevron_l: "M15 18l-6-6 6-6",
  chevron_r: "M9 18l6-6-6-6",
  search: "M21 21l-4.35-4.35 M17 11A6 6 0 1 1 5 11a6 6 0 0 1 12 0z",
  grid: "M3 3h7v7H3z M14 3h7v7h-7z M14 14h7v7h-7z M3 14h7v7H3z",
  list: "M8 6h13 M8 12h13 M8 18h13 M3 6h.01 M3 12h.01 M3 18h.01",
  clock: "M12 22A10 10 0 1 0 2 12a10 10 0 0 0 20 0z M12 6v6l4 2",
  info: "M12 16v-4 M12 8h.01 M22 12A10 10 0 1 1 2 12a10 10 0 0 1 20 0z",
};

const FILE_TYPES = { pdf: "#ef4444", txt: "#60a5fa", xlsx: "#22c55e", docx: "#818cf8", img: "#f59e0b" };

const CLASS_CONFIG = {
  confidential: { color: "#ef4444", bg: "rgba(239,68,68,0.12)", label: "CONFIDENTIAL", radius: "500m" },
  normal:       { color: "#f59e0b", bg: "rgba(245,158,11,0.12)", label: "INTERNAL",     radius: "5km"  },
  public:       { color: "#22c55e", bg: "rgba(34,197,94,0.12)",  label: "PUBLIC",       radius: "50km" },
};

// ══════════════════════════════════════════════════════════════════════════════
// WATERMARK OVERLAY
// ══════════════════════════════════════════════════════════════════════════════

const Watermark = ({ user = "john.doe@geocrypt.io", classification }) => {
  const cfg = CLASS_CONFIG[classification] || CLASS_CONFIG.normal;
  const now = new Date().toISOString().slice(0, 16).replace("T", " ");

  return (
    <div style={{
      position: "absolute", inset: 0, pointerEvents: "none", zIndex: 10,
      overflow: "hidden", userSelect: "none",
    }}>
      {[...Array(6)].map((_, row) =>
        [...Array(4)].map((_, col) => (
          <div key={`${row}-${col}`} style={{
            position: "absolute", left: `${col * 28 - 5}%`, top: `${row * 18 - 2}%`,
            transform: "rotate(-30deg)", opacity: 0.055, whiteSpace: "nowrap",
            fontFamily: "'IBM Plex Mono', monospace", fontSize: "11px",
            color: cfg.color, lineHeight: 1.6,
          }}>
            <div>{cfg.label}</div>
            <div>{user}</div>
            <div>{now}</div>
          </div>
        ))
      )}
    </div>
  );
};

// ══════════════════════════════════════════════════════════════════════════════
// PDF VIEWER
// ══════════════════════════════════════════════════════════════════════════════

const PDFViewer = ({ file, user, content }) => {
  const [page, setPage] = useState(1);
  const lines = (content || "").split("\n");
  const linesPerPage = 28;
  const totalPages = Math.ceil(lines.length / linesPerPage);
  const pageLines = lines.slice((page - 1) * linesPerPage, page * linesPerPage);

  return (
    <div style={{ height: "100%", display: "flex", flexDirection: "column", gap: 0 }}>
      <div style={{
        display: "flex", alignItems: "center", gap: 12, padding: "10px 20px",
        borderBottom: "1px solid rgba(255,255,255,0.07)", background: "rgba(0,0,0,0.2)",
        flexShrink: 0,
      }}>
        <span style={{ color: "#94a3b8", fontSize: 13, fontFamily: "'IBM Plex Mono',monospace" }}>
          Page {page} of {totalPages}
        </span>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
          <NavBtn onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1}>
            <Icon d={ICONS.chevron_l} size={16} />
          </NavBtn>
          <NavBtn onClick={() => setPage(p => Math.min(totalPages, p + 1))} disabled={page === totalPages}>
            <Icon d={ICONS.chevron_r} size={16} />
          </NavBtn>
        </div>
      </div>
      <div style={{ flex: 1, overflow: "auto", padding: "32px 40px", position: "relative" }}>
        <Watermark user={user} classification={file.classification} />
        <div style={{
          maxWidth: 680, margin: "0 auto", background: "rgba(255,255,255,0.03)",
          border: "1px solid rgba(255,255,255,0.06)", borderRadius: 4, padding: "40px 48px",
          minHeight: 480, fontFamily: "'IBM Plex Mono', monospace", fontSize: 13,
          lineHeight: 1.9, color: "#cbd5e1", whiteSpace: "pre-wrap", position: "relative",
        }}>
          {pageLines.join("\n")}
        </div>
      </div>
    </div>
  );
};

// ══════════════════════════════════════════════════════════════════════════════
// TEXT VIEWER
// ══════════════════════════════════════════════════════════════════════════════

const TXTViewer = ({ file, user, content }) => (
  <div style={{ height: "100%", overflow: "auto", position: "relative" }}>
    <Watermark user={user} classification={file.classification} />
    <div style={{
      padding: "32px 40px", fontFamily: "'IBM Plex Mono', monospace",
      fontSize: 13, lineHeight: 2, color: "#94a3b8", whiteSpace: "pre-wrap",
    }}>
      {(content || "").split("\n").map((line, i) => (
        <div key={i} style={{ display: "flex", gap: 24 }}>
          <span style={{ color: "#334155", minWidth: 32, textAlign: "right", flexShrink: 0, fontSize: 11 }}>
            {i + 1}
          </span>
          <span>{line || " "}</span>
        </div>
      ))}
    </div>
  </div>
);

// ══════════════════════════════════════════════════════════════════════════════
// SPREADSHEET VIEWER
// ══════════════════════════════════════════════════════════════════════════════

const XLSXViewer = ({ file, user, content }) => {
  const [selected, setSelected] = useState(null);
  
  // Parse CSV content into rows
  const parseContent = () => {
    if (!content) return { headers: [], rows: [] };
    const lines = content.split("\n");
    if (lines.length === 0) return { headers: [], rows: [] };
    
    const headers = lines[0].split(",").map(h => h.trim());
    const rows = lines.slice(1).map(line => line.split(",").map(cell => cell.trim())).filter(r => r.some(c => c));
    return { headers, rows };
  };
  
  const { headers, rows } = parseContent();
  const STATUS_COLOR = { "Approved": "#22c55e", "Office": "#60a5fa", "Pending": "#f59e0b" };

  return (
    <div style={{ height: "100%", overflow: "auto", position: "relative" }}>
      <Watermark user={user} classification={file.classification} />
      <div style={{ padding: "24px 32px" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead>
            <tr>
              <th style={{
                padding: "10px 16px", background: "rgba(0,0,0,0.4)", color: "#475569",
                textAlign: "left", border: "1px solid rgba(255,255,255,0.05)", fontSize: 11
              }}>#</th>
              {headers.map((h, i) => (
                <th key={i} style={{
                  padding: "10px 16px", background: "rgba(255,255,255,0.04)", color: "#94a3b8",
                  textAlign: "left", border: "1px solid rgba(255,255,255,0.05)", fontSize: 11
                }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, ri) => (
              <tr key={ri}>
                <td style={{
                  padding: "10px 16px", background: ri % 2 === 0 ? "transparent" : "rgba(255,255,255,0.015)",
                  color: "#475569", border: "1px solid rgba(255,255,255,0.05)", fontSize: 11
                }}>
                  {ri + 1}
                </td>
                {row.map((cell, ci) => (
                  <td key={ci} onClick={() => setSelected({ row: ri, col: ci })}
                    style={{
                      padding: "10px 16px", border: "1px solid rgba(255,255,255,0.05)",
                      color: STATUS_COLOR[cell] || "#cbd5e1",
                      background: selected?.row === ri && selected?.col === ci
                        ? "rgba(99,102,241,0.2)"
                        : ri % 2 === 0 ? "transparent" : "rgba(255,255,255,0.015)",
                      cursor: "default", fontSize: 12,
                    }}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};

// ══════════════════════════════════════════════════════════════════════════════
// IMAGE VIEWER
// ══════════════════════════════════════════════════════════════════════════════

const IMGViewer = ({ file, user, content }) => (
  <div style={{
    height: "100%", overflow: "auto", display: "flex", alignItems: "center",
    justifyContent: "center", padding: 32, position: "relative", background: "#080d14"
  }}>
    <Watermark user={user} classification={file.classification} />
    {content && (
      <img src={`data:${file.mime_type};base64,${content}`} alt={file.name}
        style={{ maxWidth: "90%", maxHeight: "90%", borderRadius: 4, border: "1px solid rgba(255,255,255,0.08)" }} />
    )}
  </div>
);

// ══════════════════════════════════════════════════════════════════════════════
// TOKEN TIMER
// ══════════════════════════════════════════════════════════════════════════════

const TokenTimer = ({ onExpire }) => {
  const [secs, setSecs] = useState(120);
  useEffect(() => {
    const t = setInterval(() => setSecs(s => { if (s <= 1) { clearInterval(t); onExpire(); return 0; } return s - 1; }), 1000);
    return () => clearInterval(t);
  }, [onExpire]);
  const pct = (secs / 120) * 100;
  const color = secs > 60 ? "#22c55e" : secs > 30 ? "#f59e0b" : "#ef4444";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <div style={{
        width: 48, height: 4, background: "rgba(255,255,255,0.08)", borderRadius: 99, overflow: "hidden"
      }}>
        <div style={{ height: "100%", width: `${pct}%`, background: color, transition: "width 1s linear" }} />
      </div>
      <span style={{ fontFamily: "'IBM Plex Mono',monospace", fontSize: 11, color, minWidth: 28 }}>
        {String(Math.floor(secs / 60)).padStart(2, "0")}:{String(secs % 60).padStart(2, "0")}
      </span>
    </div>
  );
};

// ══════════════════════════════════════════════════════════════════════════════
// NAV BUTTON
// ══════════════════════════════════════════════════════════════════════════════

const NavBtn = ({ children, onClick, disabled }) => (
  <button onClick={onClick} disabled={disabled} style={{
    padding: "6px 10px", borderRadius: 6, background: "rgba(255,255,255,0.05)",
    border: "1px solid rgba(255,255,255,0.08)", color: disabled ? "#334155" : "#94a3b8",
    cursor: disabled ? "not-allowed" : "pointer", display: "flex", alignItems: "center",
    transition: "all 0.15s",
  }}>
    {children}
  </button>
);

// ══════════════════════════════════════════════════════════════════════════════
// FILE CARD (GRID VIEW)
// ══════════════════════════════════════════════════════════════════════════════

const FileCard = ({ file, onOpen }) => {
  const [hover, setHover] = useState(false);
  const cfg = CLASS_CONFIG[file.classification];
  return (
    <div onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      onClick={() => onOpen(file)}
      style={{
        padding: 16, borderRadius: 10, cursor: "pointer",
        background: hover ? "rgba(255,255,255,0.05)" : "rgba(255,255,255,0.025)",
        border: `1px solid ${hover ? "rgba(255,255,255,0.12)" : "rgba(255,255,255,0.05)"}`,
        transition: "all 0.15s",
      }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: 12 }}>
        <div style={{
          width: 40, height: 40, borderRadius: 8, background: `${FILE_TYPES[file.file_type]}15`,
          border: `1px solid ${FILE_TYPES[file.file_type]}30`, display: "flex",
          alignItems: "center", justifyContent: "center"
        }}>
          <Icon d={ICONS[file.file_type]} size={20} stroke={FILE_TYPES[file.file_type]} />
        </div>
        <div style={{
          padding: "2px 8px", borderRadius: 99, fontSize: 10, background: cfg.bg,
          color: cfg.color, border: `1px solid ${cfg.color}30`, letterSpacing: "0.08em"
        }}>
          {cfg.label}
        </div>
      </div>
      <div style={{ fontSize: 13, color: "#cbd5e1", marginBottom: 4, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {file.name}
      </div>
      <div style={{ fontSize: 11, color: "#475569" }}>
        {(file.size / 1024 / 1024).toFixed(1)} MB · {file.modified}
      </div>
    </div>
  );
};

// ══════════════════════════════════════════════════════════════════════════════
// MAIN COMPONENT: FILE VIEWER
// ══════════════════════════════════════════════════════════════════════════════

export default function FileViewer() {
  const [files, setFiles] = useState([]);
  const [activeFile, setActiveFile] = useState(null);
  const [accessGranted, setAccessGranted] = useState(false);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [filterClass, setFilterClass] = useState("all");
  const [search, setSearch] = useState("");
  const [fileContent, setFileContent] = useState(null);
  const [loading, setLoading] = useState(false);

  // Fetch files from backend
  useEffect(() => {
    const fetchFiles = async () => {
      try {
        const token = localStorage.getItem("token");
        const response = await axios.get(
          `${process.env.REACT_APP_API_URL || "http://localhost:8000"}/api/files/list`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        setFiles(response.data || []);
      } catch (error) {
        console.error("Failed to fetch files:", error);
      }
    };
    fetchFiles();
  }, []);

  const filtered = files.filter(f =>
    (filterClass === "all" || f.classification === filterClass) &&
    f.name.toLowerCase().includes(search.toLowerCase())
  );

  const openFile = (file) => {
    setActiveFile(file);
    setAccessGranted(false);
    setTokenExpired(false);
    setFileContent(null);
  };

  const closeFile = () => setActiveFile(null);

  const handleAccessGranted = async ({ streamToken, gateResults }) => {
    // Set access granted and start token countdown
    setAccessGranted(true);
    
    // Fetch file content using stream token
    try {
      setLoading(true);
      const response = await axios.get(
        `${process.env.REACT_APP_API_URL || "http://localhost:8000"}/api/files/${activeFile.id}/stream?token=${streamToken}`,
        { responseType: "text" }
      );
      setFileContent(response.data);
      
      // Start token expiry countdown (2 minutes)
      setTimeout(() => {
        setTokenExpired(true);
        setAccessGranted(false);
        setFileContent(null);
      }, 2 * 60 * 1000); // 2 minutes
    } catch (error) {
      console.error("Failed to fetch file content:", error);
      setAccessGranted(false);
    } finally {
      setLoading(false);
    }
  };

  const handleAccessDenied = ({ reasons, gateResults }) => {
    console.log("Access denied:", reasons);
    // Show denial message (already shown by AccessGate component)
    setAccessGranted(false);
  };

  const handleTokenExpire = () => setTokenExpired(true);

  const fetchFileContent = async (streamToken) => {
    try {
      setLoading(true);
      const response = await axios.get(
        `${process.env.REACT_APP_API_URL || "http://localhost:8000"}/api/files/${activeFile.id}/stream?token=${streamToken}`,
        { responseType: "text" }
      );
      setFileContent(response.data);
    } catch (error) {
      console.error("Failed to fetch file content:", error);
    } finally {
      setLoading(false);
    }
  };

  const renderViewer = () => {
    if (!activeFile || !fileContent) return null;
    const user = localStorage.getItem("user_email") || "user@geocrypt.io";
    
    switch (activeFile.file_type) {
      case "pdf": return <PDFViewer file={activeFile} user={user} content={fileContent} />;
      case "txt": return <TXTViewer file={activeFile} user={user} content={fileContent} />;
      case "xlsx": return <XLSXViewer file={activeFile} user={user} content={fileContent} />;
      case "img": return <IMGViewer file={activeFile} user={user} content={fileContent} />;
      default: return <div style={{ padding: 32, color: "#94a3b8" }}>File type not supported</div>;
    }
  };

  return (
    <div style={{
      height: "100vh", display: "flex", flexDirection: "column", background: "#070b14",
      color: "#e2e8f0", fontFamily: "'IBM Plex Mono', monospace", overflow: "hidden"
    }}>
      <link href="https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Playfair+Display:wght@600;700&display=swap" rel="stylesheet" />

      {/* HEADER */}
      <header style={{
        padding: "0 24px", height: 56, display: "flex", alignItems: "center", gap: 20,
        borderBottom: "1px solid rgba(255,255,255,0.06)", background: "rgba(0,0,0,0.4)",
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Icon d={ICONS.shield} size={20} stroke="#818cf8" />
          <span style={{ fontFamily: "'Playfair Display',serif", fontSize: 18 }}>GeoCrypt Files</span>
        </div>

        <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search files…"
          style={{
            flex: 1, maxWidth: 300, padding: "8px 14px", borderRadius: 8,
            background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.08)",
            color: "#e2e8f0", fontSize: 13, fontFamily: "inherit", outline: "none",
          }} />

        <div style={{ display: "flex", gap: 6 }}>
          {["all", "confidential", "normal", "public"].map(c => {
            const cfg = c !== "all" ? CLASS_CONFIG[c] : null;
            return (
              <button key={c} onClick={() => setFilterClass(c)} style={{
                padding: "5px 14px", borderRadius: 6, fontSize: 11, cursor: "pointer",
                background: filterClass === c ? (cfg?.bg || "rgba(255,255,255,0.08)") : "transparent",
                border: `1px solid ${filterClass === c ? (cfg?.color + "60" || "rgba(255,255,255,0.2)") : "rgba(255,255,255,0.06)"}`,
                color: filterClass === c ? (cfg?.color || "#e2e8f0") : "#475569",
              }}>
                {c}
              </button>
            );
          })}
        </div>
      </header>

      {/* BODY */}
      <div style={{ flex: 1, overflow: "hidden", display: "flex" }}>
        {/* FILE BROWSER */}
        <div style={{ flex: 1, overflow: "auto", padding: 24 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 16 }}>
            {filtered.map(f => <FileCard key={f.id} file={f} onOpen={openFile} />)}
          </div>
        </div>

        {/* FILE VIEWER PANEL */}
        {activeFile && (
          <div style={{
            width: "58%", borderLeft: "1px solid rgba(255,255,255,0.07)",
            display: "flex", flexDirection: "column", overflow: "hidden",
            background: "#080d14", position: "relative",
          }}>
            {/* VIEWER HEADER */}
            <div style={{
              display: "flex", alignItems: "center", gap: 12, padding: "0 16px", height: 52,
              borderBottom: "1px solid rgba(255,255,255,0.07)", background: "rgba(0,0,0,0.3)",
            }}>
              <Icon d={ICONS[activeFile.file_type]} size={16} stroke={FILE_TYPES[activeFile.file_type]} />
              <span style={{ fontSize: 13, flex: 1 }}>{activeFile.name}</span>
              <div style={{
                padding: "3px 10px", borderRadius: 99, fontSize: 10,
                background: CLASS_CONFIG[activeFile.classification].bg,
                color: CLASS_CONFIG[activeFile.classification].color,
              }}>
                {CLASS_CONFIG[activeFile.classification].label}
              </div>
              {accessGranted && !tokenExpired && <TokenTimer onExpire={handleTokenExpire} />}
              <button onClick={closeFile} style={{
                background: "none", border: "none", color: "#475569", cursor: "pointer"
              }}>
                <Icon d={ICONS.close} size={16} />
              </button>
            </div>

              {/* CONTENT */}
            <div style={{ flex: 1, overflow: "hidden", position: "relative" }}>
              {!accessGranted && activeFile && (
                <AccessGate
                  fileId={activeFile.id}
                  fileName={activeFile.name}
                  onAccessGranted={handleAccessGranted}
                  onAccessDenied={handleAccessDenied}
                />
              )}

              {accessGranted && tokenExpired && (
                <div style={{
                  position: "absolute", inset: 0, zIndex: 50,
                  background: "rgba(7,11,20,0.96)", display: "flex", flexDirection: "column",
                  alignItems: "center", justifyContent: "center", gap: 16,
                }}>
                  <Icon d={ICONS.clock} size={40} stroke="#f59e0b" />
                  <div style={{ fontSize: 18 }}>Session Expired</div>
                  <button onClick={() => { setAccessGranted(false); setTokenExpired(false); }} style={{
                    padding: "10px 28px", borderRadius: 8, background: "rgba(99,102,241,0.15)",
                    border: "1px solid rgba(99,102,241,0.4)", color: "#818cf8", cursor: "pointer",
                  }}>
                    Re-verify Location
                  </button>
                </div>
              )}

              {accessGranted && !tokenExpired && (loading ? (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "#94a3b8" }}>
                  Loading...
                </div>
              ) : renderViewer())}
            </div>

            {/* FOOTER */}
            {accessGranted && !tokenExpired && (
              <div style={{
                padding: "8px 16px", borderTop: "1px solid rgba(255,255,255,0.05)",
                background: "rgba(0,0,0,0.3)", fontSize: 11, color: "#334155",
              }}>
                View only · No download · AES-256-GCM encrypted
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
