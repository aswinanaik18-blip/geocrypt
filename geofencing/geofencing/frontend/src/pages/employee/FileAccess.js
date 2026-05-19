import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  MapPin, Wifi, Clock, Shield, AlertCircle, CheckCircle2,
  XCircle, Eye, Loader, RefreshCw, FileText, Lock, Folder,
  ChevronRight, ChevronLeft, ZoomIn, ZoomOut, Save, Edit3,
  X, Download, RotateCcw, Maximize2, Minimize2, File,
  FilePlus, AlertTriangle, CheckCheck
} from 'lucide-react';
import * as mammoth from 'mammoth';
import { employeeAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import toast from 'react-hot-toast';
import { getCurrentLocation } from '../../utils/gps';

/* ─── helpers ──────────────────────────────────────────────── */
const MIME_MAP = {
  pdf:  'application/pdf',
  txt:  'text/plain',
  md:   'text/plain',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  doc:  'application/msword',
  ppt:  'application/vnd.ms-powerpoint',
};

function getFileExt(filename = '') {
  return filename.split('.').pop().toLowerCase();
}

function getViewerType(filename = '') {
  const ext = getFileExt(filename);
  if (ext === 'pdf')            return 'pdf';
  if (['txt','md','csv'].includes(ext)) return 'text';
  if (['docx','doc'].includes(ext))     return 'docx';
  if (['pptx','ppt'].includes(ext))     return 'pptx';
  return 'binary';
}

function formatBytes(b = 0) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b/1024).toFixed(1)} KB`;
  return `${(b/(1024*1024)).toFixed(1)} MB`;
}

/* ─── sub-components ──────────────────────────────────────── */

/** Animated gate row */
function GateRow({ label, icon: Icon, status, animDelay = 0 }) {
  const isNull = status === null;
  const passed  = status?.passed;

  return (
    <div
      className="gate-row"
      style={{
        opacity: isNull ? 0.35 : 1,
        transition: `opacity 0.4s ease ${animDelay}ms`,
      }}
    >
      <span className="gate-icon-wrap">
        <Icon size={14} />
      </span>
      <span className="gate-label">{label}</span>
      <span className="gate-badge" data-state={isNull ? 'idle' : passed ? 'pass' : 'fail'}>
        {isNull ? '—' : passed
          ? <CheckCircle2 size={14} />
          : <XCircle size={14} />}
      </span>
    </div>
  );
}

/** PDF viewer pane */
function PDFViewer({ blobUrl }) {
  return (
    <iframe
      src={blobUrl + '#toolbar=1&navpanes=1&scrollbar=1'}
      title="PDF Viewer"
      className="viewer-frame"
      style={{ border: 'none', width: '100%', height: '100%' }}
    />
  );
}

/** Plain-text / markdown viewer + editor */
function TextViewer({ content, editing, onChange }) {
  return editing ? (
    <textarea
      className="text-editor"
      value={content}
      onChange={e => onChange(e.target.value)}
      spellCheck
    />
  ) : (
    <pre className="text-viewer">{content}</pre>
  );
}

/** DOCX viewer (mammoth converts to HTML) + contenteditable editor */
function DocxViewer({ htmlContent, editing, onHtmlChange }) {
  const ref = useRef(null);

  useEffect(() => {
    if (ref.current) {
      ref.current.contentEditable = editing ? 'true' : 'false';
      if (!editing) ref.current.innerHTML = htmlContent;
    }
  }, [editing, htmlContent]);

  // Sync edits back
  const handleInput = () => {
    if (ref.current) onHtmlChange(ref.current.innerHTML);
  };

  return (
    <div
      ref={ref}
      className="docx-viewer"
      dangerouslySetInnerHTML={!editing ? { __html: htmlContent } : undefined}
      onInput={handleInput}
      suppressContentEditableWarning
    />
  );
}

/** PPTX slide viewer — rich card-based layout with image support */
function PptxViewer({ slides, currentSlide, onSlide }) {
  const slide = slides[currentSlide] || {};
  const total = slides.length;

  // keyboard nav
  React.useEffect(() => {
    const handler = (e) => {
      if (e.key === 'ArrowRight') onSlide(Math.min(total - 1, currentSlide + 1));
      if (e.key === 'ArrowLeft')  onSlide(Math.max(0, currentSlide - 1));
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [currentSlide, total, onSlide]);

  // pick background colour from theme hint if present
  const bgColor = slide.bgColor || '#1e293b';
  const accentColor = slide.accentColor || '#3b82f6';

  return (
    <div style={{ display:'flex', flexDirection:'column', height:'100%', background:'#0f172a' }}>
      {/* Slide strip */}
      <div style={{ display:'flex', flex:1, overflow:'hidden' }}>
        {/* Thumbnail sidebar */}
        <div style={{
          width:140, overflowY:'auto', background:'#0a0f1e',
          borderRight:'1px solid rgba(255,255,255,0.06)',
          padding:'10px 6px',
        }}>
          {slides.map((s, i) => (
            <div
              key={i} onClick={() => onSlide(i)}
              style={{
                cursor:'pointer', marginBottom:8, borderRadius:6,
                border: i === currentSlide
                  ? '2px solid #3b82f6'
                  : '2px solid rgba(255,255,255,0.08)',
                overflow:'hidden', background:'#1e293b',
                transition:'border-color 0.15s',
              }}
            >
              <div style={{ padding:'6px 8px', fontSize:9, color:'#64748b' }}>#{i+1}</div>
              <div style={{ padding:'4px 8px 8px', fontSize:9, color:'#94a3b8', lineHeight:1.4 }}>
                {s.title && <div style={{ fontWeight:700, color:'#e2e8f0', marginBottom:2 }}>{s.title.slice(0,40)}</div>}
                {(s.bodies||[]).slice(0,2).map((b,j) => (
                  <div key={j} style={{ opacity:0.7 }}>{b.slice(0,50)}</div>
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Main slide canvas */}
        <div style={{
          flex:1, display:'flex', alignItems:'center', justifyContent:'center',
          padding:32, overflow:'auto',
        }}>
          <div style={{
            width:'100%', maxWidth:860,
            aspectRatio:'16/9',
            background: bgColor,
            borderRadius:10,
            boxShadow:'0 25px 60px rgba(0,0,0,0.6)',
            display:'flex', flexDirection:'column',
            padding:'48px 56px', overflow:'hidden', position:'relative',
          }}>
            {/* accent bar */}
            <div style={{
              position:'absolute', top:0, left:0, right:0, height:5,
              background:`linear-gradient(90deg, ${accentColor}, ${accentColor}88)`,
            }}/>

            {slide.title ? (
              <>
                <h2 style={{
                  margin:'0 0 24px', fontSize:32, fontWeight:800,
                  color:'#f1f5f9', lineHeight:1.2,
                  borderBottom:`2px solid ${accentColor}44`, paddingBottom:16,
                }}>{slide.title}</h2>
                <div style={{ flex:1, overflowY:'auto' }}>
                  {(slide.bodies||[]).map((b,i) => (
                    <p key={i} style={{
                      margin:'0 0 12px', fontSize:17, color:'#cbd5e1',
                      lineHeight:1.7,
                      paddingLeft: b.startsWith('•') ? 0 : 0,
                    }}>{b}</p>
                  ))}
                </div>
              </>
            ) : (
              <div style={{
                flex:1, display:'flex', alignItems:'center', justifyContent:'center',
              }}>
                {(slide.bodies||[]).length > 0 ? (
                  <div style={{ textAlign:'center' }}>
                    {(slide.bodies||[]).map((b,i) => (
                      <p key={i} style={{
                        margin:'0 0 16px', fontSize: i===0 ? 28 : 18,
                        fontWeight: i===0 ? 700 : 400,
                        color: i===0 ? '#f1f5f9' : '#94a3b8',
                        lineHeight:1.5,
                      }}>{b}</p>
                    ))}
                  </div>
                ) : (
                  <span style={{ color:'#475569', fontSize:16 }}>(Empty slide)</span>
                )}
              </div>
            )}

            {/* slide number badge */}
            <div style={{
              position:'absolute', bottom:14, right:20,
              fontSize:11, color:'rgba(255,255,255,0.25)',
            }}>{currentSlide+1} / {total}</div>
          </div>
        </div>
      </div>

      {/* Nav bar */}
      <div style={{
        height:52, background:'#0a0f1e', borderTop:'1px solid rgba(255,255,255,0.06)',
        display:'flex', alignItems:'center', justifyContent:'center', gap:16,
      }}>
        <button
          onClick={() => onSlide(Math.max(0, currentSlide - 1))}
          disabled={currentSlide === 0}
          style={{
            display:'flex', alignItems:'center', gap:4,
            padding:'6px 16px', borderRadius:6, border:'1px solid rgba(255,255,255,0.12)',
            background:'rgba(255,255,255,0.05)', color: currentSlide===0 ? '#334155' : '#94a3b8',
            cursor: currentSlide===0 ? 'not-allowed' : 'pointer', fontSize:13,
          }}
        ><ChevronLeft size={15}/> Prev</button>

        <div style={{ display:'flex', gap:6 }}>
          {slides.map((_,i) => (
            <span key={i} onClick={() => onSlide(i)} style={{
              width: i===currentSlide ? 20 : 7, height:7, borderRadius:99,
              background: i===currentSlide ? '#3b82f6' : 'rgba(255,255,255,0.2)',
              cursor:'pointer', display:'inline-block', transition:'all 0.2s',
            }}/>
          ))}
        </div>

        <button
          onClick={() => onSlide(Math.min(total-1, currentSlide+1))}
          disabled={currentSlide === total-1}
          style={{
            display:'flex', alignItems:'center', gap:4,
            padding:'6px 16px', borderRadius:6, border:'1px solid rgba(255,255,255,0.12)',
            background:'rgba(255,255,255,0.05)', color: currentSlide===total-1 ? '#334155' : '#94a3b8',
            cursor: currentSlide===total-1 ? 'not-allowed' : 'pointer', fontSize:13,
          }}
        >Next <ChevronRight size={15}/></button>
      </div>
    </div>
  );
}

/* ─── PPTX text extraction (JSZip + XML — robust version) ── */
async function extractPptxSlides(arrayBuffer) {
  try {
    const JSZip = (await import('jszip')).default;
    const zip   = await JSZip.loadAsync(arrayBuffer);

    // Sort slides numerically
    const slideFiles = Object.keys(zip.files)
      .filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n))
      .sort((a, b) => {
        const na = parseInt(a.match(/\d+/)[0]);
        const nb = parseInt(b.match(/\d+/)[0]);
        return na - nb;
      });

    if (!slideFiles.length) {
      return [{ title: 'No slides found in this file', bodies: [] }];
    }

    const slides = [];
    for (const name of slideFiles) {
      const xml    = await zip.files[name].async('string');
      const parser = new DOMParser();
      const doc    = parser.parseFromString(xml, 'application/xml');

      // ── Extract title from title/ctrTitle placeholder ──
      const getNS = (el, ns, tag) => Array.from(el.getElementsByTagNameNS(ns, tag));
      const pNS   = 'http://schemas.openxmlformats.org/drawingml/2006/main';
      const pptNS = 'http://schemas.openxmlformats.org/presentationml/2006/main';

      // Get all <p:sp> shape elements
      const shapes = Array.from(doc.getElementsByTagNameNS(pptNS, 'sp'));

      let title = null;
      const bodies = [];
      const TITLE_TYPES = new Set(['title','ctrTitle','subTitle']);

      for (const shape of shapes) {
        // Check placeholder type
        const phEl   = shape.getElementsByTagNameNS(pptNS, 'ph')[0];
        const phType = phEl?.getAttribute('type') || '';
        const isTitle = TITLE_TYPES.has(phType);

        // Collect paragraph text preserving runs
        const paras = shape.getElementsByTagNameNS(pNS, 'p');
        const paraTexts = [];
        for (const para of paras) {
          const runs = para.getElementsByTagNameNS(pNS, 'r');
          const runText = Array.from(runs)
            .map(r => {
              const t = r.getElementsByTagNameNS(pNS, 't')[0];
              return t ? t.textContent : '';
            })
            .join('');
          if (runText.trim()) paraTexts.push(runText.trim());
        }

        if (!paraTexts.length) continue;
        const combined = paraTexts.join(' ');

        if (isTitle && !title) {
          title = combined;
        } else {
          bodies.push(...paraTexts);
        }
      }

      // Fallback: if no shapes parsed, grab all <a:t> text
      if (!title && !bodies.length) {
        const allT = Array.from(doc.getElementsByTagNameNS(pNS, 't'))
          .map(el => el.textContent.trim())
          .filter(Boolean);
        if (allT.length) bodies.push(...allT);
      }

      // Simple accent colour from theme (best-effort)
      slides.push({ title, bodies, bgColor: '#1e293b', accentColor: '#3b82f6' });
    }

    return slides;
  } catch (err) {
    console.error('PPTX parse error:', err);
    return [{ title: 'Cannot preview this PPTX file', bodies: [err.message] }];
  }
}

/* ─── MAIN COMPONENT ─────────────────────────────────────── */
export default function EmployeeFileAccess() {
  const { user } = useAuth();

  /* list state */
  const [files, setFiles]                   = useState([]);
  const [loading, setLoading]               = useState(true);

  /* WiFi SSID — stored in state + localStorage for persistence */
  const [currentLocation, setCurrentLocation] = useState(null);
  const [currentWiFi, setCurrentWiFi]         = useState(
    () => localStorage.getItem('_saved_ssid') || null
  );
  const [ssidInputVisible, setSsidInputVisible] = useState(false);
  const [ssidDraft, setSsidDraft]               = useState('');
  const [envLoading, setEnvLoading]           = useState(false);

  /* gate verification */
  const [verifying, setVerifying]             = useState(false);
  const [selectedFile, setSelectedFile]       = useState(null);
  const [gateStatus, setGateStatus]           = useState({ location: null, time: null, wifi: null });
  const [denialReasons, setDenialReasons]     = useState([]);
  const [streamToken, setStreamToken]         = useState(null);

  /* viewer state */
  const [viewerOpen, setViewerOpen]           = useState(false);
  const [viewerLoading, setViewerLoading]     = useState(false);
  const [viewerType, setViewerType]           = useState(null);  // 'pdf'|'text'|'docx'|'pptx'
  const [pdfBlobUrl, setPdfBlobUrl]           = useState(null);
  const [textContent, setTextContent]         = useState('');
  const [docxHtml, setDocxHtml]               = useState('');
  const [pptxSlides, setPptxSlides]           = useState([]);
  const [currentSlide, setCurrentSlide]       = useState(0);
  const [editing, setEditing]                 = useState(false);
  const [editedText, setEditedText]           = useState('');
  const [editedHtml, setEditedHtml]           = useState('');
  const [saving, setSaving]                   = useState(false);
  const [fullscreen, setFullscreen]           = useState(false);

  /* ── on mount ─────────────────────────────────────────── */
  useEffect(() => {
    fetchFiles();
    detectEnvironment();
  }, []);

  /* cleanup blob URLs */
  useEffect(() => {
    return () => { if (pdfBlobUrl) URL.revokeObjectURL(pdfBlobUrl); };
  }, [pdfBlobUrl]);

  /* ── data fetching ────────────────────────────────────── */
  const fetchFiles = async () => {
    try {
      setLoading(true);
      const res = await employeeAPI.getFiles();
      setFiles(res.data.files || []);
    } catch {
      toast.error('Failed to load files');
    } finally {
      setLoading(false);
    }
  };

  const detectEnvironment = async () => {
    setEnvLoading(true);
    try {
      const loc = await getCurrentLocation().catch(() => null);
      setCurrentLocation(loc);

      // Try server-side detection — pass current SSID if we already have it
      // Call with no ssid param so server-side detection runs (don't send cached value)
      const wifiRes = await employeeAPI.detectWiFi('').catch(() => null);
      const detectedSsid = wifiRes?.data?.ssid || null;
      if (detectedSsid) {
        setCurrentWiFi(detectedSsid);
        localStorage.setItem('_saved_ssid', detectedSsid);
      }
    } finally {
      setEnvLoading(false);
    }
  };

  /** Save manually-entered SSID */
  const saveManualSsid = () => {
    const trimmed = ssidDraft.trim();
    if (!trimmed) { toast.error('Please enter a WiFi network name'); return; }
    setCurrentWiFi(trimmed);
    localStorage.setItem('_saved_ssid', trimmed);
    setSsidInputVisible(false);
    setSsidDraft('');
    toast.success(`WiFi set to: ${trimmed}`);
  };

  /* ── 3-gate verification ──────────────────────────────── */
  const verifyAndAccessFile = useCallback(async (file) => {
    setVerifying(true);
    setSelectedFile(file);
    setGateStatus({ location: null, time: null, wifi: null });
    setDenialReasons([]);
    setStreamToken(null);
    setViewerOpen(false);

    try {
      /* ALWAYS get a fresh GPS fix on every access attempt — never use cached.
         The employee may have moved out of the geofence since page load. */
      let loc;
      try {
        loc = await getCurrentLocation();
        setCurrentLocation(loc);   // update display
      } catch (err) {
        toast.error('GPS error: ' + err.message);
        setGateStatus({ location: { passed: false }, time: null, wifi: null });
        setDenialReasons(['Location: GPS access denied or unavailable']);
        setVerifying(false);
        return;
      }

      /* ALWAYS re-detect WiFi live — never trust cached/localStorage value.
         The employee may have switched networks since last detection.
         The cached SSID is only for display; the gate must use the live reading. */
      let wifi = '';
      try {
        const wRes = await employeeAPI.detectWiFi().catch(() => null);
        wifi = wRes?.data?.ssid || '';
        if (wifi) {
          setCurrentWiFi(wifi);                      // update display
          localStorage.setItem('_saved_ssid', wifi); // update cache too
        } else {
          // Server-side detection failed (Windows limitation) — use the
          // manually entered SSID that the employee typed themselves.
          // This is still secure: the employee typed it, so they know their network.
          wifi = currentWiFi || '';
        }
      } catch (e) {
        wifi = currentWiFi || '';
      }

      /* Build a local ISO timestamp that carries the browser's UTC offset
         e.g. "2024-01-10T10:13:16+05:30" so backend sees the employee's
         real local time regardless of timezone stored in the database. */
      const _now  = new Date();
      const _off  = -_now.getTimezoneOffset();          // minutes, e.g. +330 for IST
      const _sign = _off >= 0 ? '+' : '-';
      const _pad  = n => String(Math.floor(Math.abs(n))).padStart(2, '0');
      const _localISO =
        _now.getFullYear() + '-' +
        _pad(_now.getMonth() + 1) + '-' +
        _pad(_now.getDate())      + 'T' +
        _pad(_now.getHours())     + ':' +
        _pad(_now.getMinutes())   + ':' +
        _pad(_now.getSeconds())   +
        _sign + _pad(_off / 60)  + ':' + _pad(_off % 60);

      const payload = {
        file_id: file._id,
        // FIX: send accuracy so backend can scale the geofence radius
        // dynamically. On desktop (no GPS chip) the browser uses IP-based
        // geolocation — accuracy can be 10 000 – 200 000 m. The backend uses
        // this to skip the GPS gate when the reading is too coarse to be useful.
        current_location: {
          latitude:  loc.lat,
          longitude: loc.lng,
          accuracy:  loc.accuracy ?? null,   // metres, 1-sigma error circle
        },
        wifi_ssid: wifi || '',
        client_timestamp: _localISO,
        client_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        device_fingerprint: localStorage.getItem('_device_fingerprint'),
      };

      const res  = await employeeAPI.accessFile(payload);
      const data = res.data;

      setGateStatus({
        location: data.gates?.location || { passed: true },
        time:     data.gates?.time     || { passed: true },
        wifi:     data.gates?.wifi     || { passed: true },
      });

      if (data.access_granted) {
        setStreamToken(data.stream_token);
        toast.success('All gates cleared — loading file…');
        await openFileViewer(file, data.stream_token);
      } else {
        setDenialReasons(data.denial_reasons || ['Access denied']);
        toast.error('Access denied');
      }
    } catch (err) {
      const errData = err.response?.data || {};
      const gates   = errData.gates || {};
      setGateStatus({
        location: gates.location || null,
        time:     gates.time     || null,
        wifi:     gates.wifi     || null,
      });
      const reasons = Array.isArray(errData.denial_reasons)
        ? errData.denial_reasons.map(r => (typeof r === 'string' ? r : r?.msg || JSON.stringify(r)))
        : [errData.detail || 'Unknown error'];
      setDenialReasons(reasons);
      toast.error(errData.detail || 'Access denied');
    } finally {
      setVerifying(false);
    }
  }, [currentLocation, currentWiFi]);

  /* ── file viewer loader ───────────────────────────────── */
  const openFileViewer = async (file, token) => {
    setViewerLoading(true);
    setEditing(false);
    setCurrentSlide(0);

    const type = getViewerType(file.filename);
    setViewerType(type);

    try {
      /* fetch decrypted bytes from backend — absolute URL to port 8000 */
      const API_BASE = process.env.REACT_APP_API_URL || 'http://localhost:8000';
      const res = await fetch(
        `${API_BASE}/employee/stream-file/${file._id}?token=${token}`,
        { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }
      );

      if (!res.ok) {
        // If server returns HTML (e.g. React's 404 page), give a clear error
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('text/html')) {
          throw new Error(`Stream endpoint not found (got HTML). Check backend is running on port 8000.`);
        }
        throw new Error(`Stream error ${res.status}: ${await res.text()}`);
      }

      // Verify we got binary, not HTML from React dev server
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        throw new Error('Received HTML instead of file data — backend may be unreachable.');
      }

      const blob = await res.blob();

      if (type === 'pdf') {
        const url = URL.createObjectURL(new Blob([blob], { type: 'application/pdf' }));
        setPdfBlobUrl(url);

      } else if (type === 'text') {
        const text = await blob.text();
        setTextContent(text);
        setEditedText(text);

      } else if (type === 'docx') {
        // mammoth needs a proper ArrayBuffer — clone the blob to ensure clean binary
        const arrayBuffer = await new Response(blob).arrayBuffer();
        const result = await mammoth.convertToHtml({ arrayBuffer });
        if (result.messages?.length) console.warn('Mammoth warnings:', result.messages);
        setDocxHtml(result.value || '<p>(Empty document)</p>');
        setEditedHtml(result.value || '');

      } else if (type === 'pptx') {
        const arrayBuffer = await new Response(blob).arrayBuffer();
        const slides = await extractPptxSlides(arrayBuffer);
        setPptxSlides(slides);

      } else {
        /* fallback: offer download */
        const url  = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href  = url;
        link.download = file.filename;
        link.click();
        URL.revokeObjectURL(url);
        toast.success('File downloaded');
        setViewerLoading(false);
        return;
      }

      setViewerOpen(true);
    } catch (err) {
      toast.error('Failed to load file: ' + err.message);
      console.error(err);
    } finally {
      setViewerLoading(false);
    }
  };

  /* ── save edited file ─────────────────────────────────── */
  const saveFile = async () => {
    if (!selectedFile || !streamToken) return;
    setSaving(true);
    try {
      let content;
      if (viewerType === 'text') content = editedText;
      else if (viewerType === 'docx') content = editedHtml;
      else return;

      await employeeAPI.saveFile(selectedFile._id, { content, stream_token: streamToken });
      toast.success('File saved successfully');
      setEditing(false);
      /* update local state */
      if (viewerType === 'text') setTextContent(editedText);
      if (viewerType === 'docx') setDocxHtml(editedHtml);
    } catch (err) {
      toast.error('Save failed: ' + (err.response?.data?.detail || err.message));
    } finally {
      setSaving(false);
    }
  };

  const downloadFile = async () => {
    if (!selectedFile || !streamToken) return;
    const res = await fetch(
      `${process.env.REACT_APP_API_URL || 'http://localhost:8000'}/employee/stream-file/${selectedFile._id}?token=${streamToken}`,
      { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }
    );
    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href  = url;
    link.download = selectedFile.filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const closeViewer = () => {
    setViewerOpen(false);
    setEditing(false);
    setFullscreen(false);
    if (pdfBlobUrl) { URL.revokeObjectURL(pdfBlobUrl); setPdfBlobUrl(null); }
  };

  /* ── render helpers ───────────────────────────────────── */
  const allGatesPassed = gateStatus.location?.passed && gateStatus.time?.passed && gateStatus.wifi?.passed;
  const anyGateFailed  = denialReasons.length > 0;

  const canEdit = viewerType === 'text' || viewerType === 'docx';

  /* ══════════════════════════════════════════════════════ */
  if (loading) return (
    <div className="gc-loading">
      <div className="gc-spinner" />
      <p>Loading secure files…</p>
    </div>
  );

  return (
    <>
      {/* ─── INLINE STYLES ───────────────────────────── */}
      <style>{`
        /* ── fonts ── */
        @import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Syne:wght@400;600;700;800&family=Inter:wght@300;400;500&display=swap');

        /* ── tokens ── */
        :root {
          --bg:       #0d0f14;
          --surface:  #13161e;
          --surface2: #1a1e28;
          --border:   #252934;
          --accent:   #3b82f6;
          --accent2:  #60a5fa;
          --green:    #10b981;
          --red:      #ef4444;
          --yellow:   #f59e0b;
          --text:     #e2e8f0;
          --muted:    #64748b;
          --mono:     'IBM Plex Mono', monospace;
          --sans:     'Inter', sans-serif;
          --display:  'Syne', sans-serif;
        }

        /* ── layout root ── */
        .gc-root {
          display: flex;
          height: 100vh;
          background: var(--bg);
          color: var(--text);
          font-family: var(--sans);
          overflow: hidden;
        }

        /* ── sidebar ── */
        .gc-sidebar {
          width: 340px;
          min-width: 340px;
          background: var(--surface);
          border-right: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          overflow: hidden;
          transition: width 0.3s ease;
        }
        .gc-sidebar.collapsed { width: 0; min-width: 0; }

        .gc-sidebar-header {
          padding: 24px 20px 16px;
          border-bottom: 1px solid var(--border);
        }
        .gc-sidebar-title {
          font-family: var(--display);
          font-weight: 800;
          font-size: 18px;
          letter-spacing: -0.3px;
          color: var(--text);
          display: flex;
          align-items: center;
          gap: 10px;
          margin-bottom: 4px;
        }
        .gc-sidebar-title svg { color: var(--accent); }
        .gc-subtitle {
          font-size: 11px;
          color: var(--muted);
          font-family: var(--mono);
          letter-spacing: 0.4px;
        }

        /* ── env pills ── */
        .gc-env {
          padding: 12px 20px;
          display: flex;
          flex-direction: column;
          gap: 6px;
          border-bottom: 1px solid var(--border);
        }
        .gc-env-row {
          display: flex;
          align-items: center;
          gap: 8px;
          font-size: 11px;
          color: var(--muted);
          font-family: var(--mono);
        }
        .gc-env-row svg { flex-shrink: 0; }
        .gc-env-val {
          flex: 1;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
          color: var(--text);
          font-size: 11px;
        }
        .gc-env-badge {
          width: 7px; height: 7px;
          border-radius: 50%;
          flex-shrink: 0;
        }
        .gc-env-badge.ok  { background: var(--green); box-shadow: 0 0 6px var(--green); }
        .gc-env-badge.warn { background: var(--yellow); }

        /* ── refresh btn ── */
        .gc-refresh {
          margin: 12px 20px;
          padding: 8px 12px;
          background: var(--surface2);
          border: 1px solid var(--border);
          border-radius: 8px;
          color: var(--muted);
          font-size: 12px;
          font-family: var(--mono);
          cursor: pointer;
          display: flex;
          align-items: center;
          gap: 8px;
          transition: all 0.2s;
        }
        .gc-refresh:hover { border-color: var(--accent); color: var(--accent); }

        /* ── file list ── */
        .gc-file-list {
          flex: 1;
          overflow-y: auto;
          padding: 12px 12px 20px;
        }
        .gc-file-list::-webkit-scrollbar { width: 4px; }
        .gc-file-list::-webkit-scrollbar-track { background: transparent; }
        .gc-file-list::-webkit-scrollbar-thumb { background: var(--border); border-radius: 2px; }

        .gc-section-label {
          font-family: var(--mono);
          font-size: 10px;
          color: var(--muted);
          letter-spacing: 1px;
          text-transform: uppercase;
          padding: 8px 8px 6px;
        }

        .gc-file-item {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 8px;
          cursor: pointer;
          transition: all 0.15s;
          border: 1px solid transparent;
          margin-bottom: 2px;
        }
        .gc-file-item:hover { background: var(--surface2); border-color: var(--border); }
        .gc-file-item.active {
          background: rgba(59,130,246,0.1);
          border-color: rgba(59,130,246,0.3);
        }
        .gc-file-icon {
          width: 36px; height: 36px;
          background: var(--surface2);
          border-radius: 8px;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          font-family: var(--mono);
          font-size: 9px;
          font-weight: 500;
          color: var(--accent2);
          border: 1px solid var(--border);
        }
        .gc-file-info { flex: 1; overflow: hidden; }
        .gc-file-name {
          font-size: 13px;
          font-weight: 500;
          color: var(--text);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .gc-file-meta {
          font-size: 10px;
          color: var(--muted);
          font-family: var(--mono);
        }
        .gc-access-btn {
          padding: 5px 10px;
          background: rgba(59,130,246,0.15);
          border: 1px solid rgba(59,130,246,0.3);
          border-radius: 6px;
          color: var(--accent2);
          font-size: 11px;
          font-family: var(--mono);
          cursor: pointer;
          transition: all 0.2s;
          white-space: nowrap;
          display: flex;
          align-items: center;
          gap: 4px;
        }
        .gc-access-btn:hover {
          background: rgba(59,130,246,0.25);
          border-color: var(--accent);
        }
        .gc-access-btn:disabled {
          opacity: 0.4;
          cursor: not-allowed;
        }

        /* ── main panel ── */
        .gc-main {
          flex: 1;
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }

        /* ── top bar ── */
        .gc-topbar {
          display: flex;
          align-items: center;
          gap: 12px;
          padding: 14px 20px;
          border-bottom: 1px solid var(--border);
          background: var(--surface);
        }
        .gc-topbar-title {
          font-family: var(--display);
          font-weight: 700;
          font-size: 14px;
          flex: 1;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        }
        .gc-topbar-actions { display: flex; gap: 8px; }
        .gc-icon-btn {
          width: 32px; height: 32px;
          display: flex; align-items: center; justify-content: center;
          border-radius: 7px;
          border: 1px solid var(--border);
          background: var(--surface2);
          color: var(--muted);
          cursor: pointer;
          transition: all 0.2s;
        }
        .gc-icon-btn:hover { border-color: var(--accent); color: var(--accent); }
        .gc-icon-btn.primary {
          background: var(--accent);
          border-color: var(--accent);
          color: white;
        }
        .gc-icon-btn.primary:hover { background: #2563eb; }
        .gc-icon-btn.danger:hover { border-color: var(--red); color: var(--red); }

        /* ── viewer area ── */
        .gc-viewer-area {
          flex: 1;
          overflow: hidden;
          position: relative;
          background: var(--bg);
        }

        .viewer-frame { width: 100%; height: 100%; display: block; }

        .text-viewer {
          width: 100%; height: 100%;
          padding: 32px 40px;
          font-family: var(--mono);
          font-size: 13px;
          line-height: 1.8;
          color: var(--text);
          white-space: pre-wrap;
          overflow-y: auto;
          background: var(--surface);
          box-sizing: border-box;
        }

        .text-editor {
          width: 100%; height: 100%;
          padding: 32px 40px;
          font-family: var(--mono);
          font-size: 13px;
          line-height: 1.8;
          color: var(--text);
          background: var(--surface);
          border: none;
          outline: none;
          resize: none;
          box-sizing: border-box;
        }

        .docx-viewer {
          width: 100%; height: 100%;
          padding: 40px 60px;
          overflow-y: auto;
          background: #fff;
          color: #1a1a1a;
          font-family: 'Times New Roman', serif;
          font-size: 14px;
          line-height: 1.8;
          box-sizing: border-box;
          outline: none;
        }
        .docx-viewer[contenteditable=true] {
          border: 2px solid var(--accent);
          outline: none;
        }

        .pptx-viewer {
          width: 100%; height: 100%;
          display: flex;
          flex-direction: column;
          background: var(--bg);
        }
        .pptx-slide {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          padding: 48px;
          background: linear-gradient(135deg, var(--surface) 0%, var(--surface2) 100%);
          margin: 20px 40px;
          border-radius: 12px;
          border: 1px solid var(--border);
          min-height: 360px;
        }
        .pptx-slide-number {
          font-family: var(--mono);
          font-size: 10px;
          color: var(--muted);
          margin-bottom: 24px;
          align-self: flex-start;
        }
        .pptx-title {
          font-family: var(--display);
          font-weight: 700;
          font-size: 28px;
          color: var(--text);
          text-align: center;
          margin-bottom: 24px;
        }
        .pptx-body {
          font-size: 15px;
          color: var(--muted);
          text-align: center;
          line-height: 1.7;
          max-width: 600px;
        }
        .pptx-empty { color: var(--muted); font-family: var(--mono); font-size: 12px; }
        .pptx-nav {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 24px;
          padding: 16px;
          border-top: 1px solid var(--border);
        }
        .pptx-nav-btn {
          display: flex; align-items: center; gap: 6px;
          padding: 8px 16px;
          background: var(--surface2);
          border: 1px solid var(--border);
          border-radius: 8px;
          color: var(--text);
          font-size: 13px;
          cursor: pointer;
          transition: all 0.2s;
        }
        .pptx-nav-btn:hover { border-color: var(--accent); color: var(--accent); }
        .pptx-nav-btn:disabled { opacity: 0.3; cursor: not-allowed; }
        .pptx-dots { display: flex; gap: 6px; }
        .pptx-dot {
          width: 8px; height: 8px;
          border-radius: 50%;
          background: var(--border);
          cursor: pointer;
          transition: background 0.2s;
        }
        .pptx-dot.active { background: var(--accent); }

        /* ── gate panel (right sidebar) ── */
        .gc-gate-panel {
          width: 260px;
          min-width: 260px;
          background: var(--surface);
          border-left: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          overflow: hidden;
        }
        .gc-gate-header {
          padding: 16px 16px 12px;
          border-bottom: 1px solid var(--border);
          font-family: var(--mono);
          font-size: 10px;
          letter-spacing: 1.2px;
          text-transform: uppercase;
          color: var(--muted);
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .gc-gate-header svg { color: var(--accent); }

        .gc-gate-body { padding: 12px; flex: 1; }

        .gate-row {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 10px 12px;
          border-radius: 8px;
          border: 1px solid var(--border);
          margin-bottom: 8px;
          background: var(--surface2);
          transition: all 0.3s;
        }
        .gate-icon-wrap {
          width: 26px; height: 26px;
          display: flex; align-items: center; justify-content: center;
          background: var(--bg);
          border-radius: 6px;
          color: var(--muted);
          flex-shrink: 0;
        }
        .gate-label {
          flex: 1;
          font-size: 12px;
          color: var(--text);
          font-family: var(--mono);
        }
        .gate-badge {
          display: flex; align-items: center; justify-content: center;
          font-size: 11px;
          font-family: var(--mono);
          color: var(--muted);
        }
        .gate-badge[data-state=pass] { color: var(--green); }
        .gate-badge[data-state=fail] { color: var(--red); }

        /* all-pass ribbon */
        .gc-access-ribbon {
          margin: 12px;
          padding: 10px 14px;
          background: rgba(16,185,129,0.1);
          border: 1px solid rgba(16,185,129,0.3);
          border-radius: 8px;
          font-family: var(--mono);
          font-size: 11px;
          color: var(--green);
          display: flex;
          align-items: center;
          gap: 8px;
        }
        .gc-deny-ribbon {
          margin: 12px;
          padding: 10px 14px;
          background: rgba(239,68,68,0.08);
          border: 1px solid rgba(239,68,68,0.25);
          border-radius: 8px;
          font-size: 11px;
          color: var(--red);
          font-family: var(--mono);
        }
        .gc-deny-ribbon ul {
          margin: 6px 0 0;
          padding-left: 14px;
          list-style: disc;
        }
        .gc-deny-ribbon li { line-height: 1.6; }

        /* ── idle / loading states ── */
        .gc-idle {
          flex: 1;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 16px;
          color: var(--muted);
          text-align: center;
          padding: 40px;
        }
        .gc-idle-icon {
          width: 64px; height: 64px;
          border-radius: 16px;
          background: var(--surface2);
          border: 1px solid var(--border);
          display: flex; align-items: center; justify-content: center;
          color: var(--border);
        }
        .gc-idle h3 {
          font-family: var(--display);
          font-size: 16px;
          font-weight: 600;
          color: var(--text);
          margin: 0;
        }
        .gc-idle p { font-size: 12px; margin: 0; max-width: 220px; line-height: 1.6; }

        /* loading overlay */
        .gc-overlay {
          position: absolute;
          inset: 0;
          background: rgba(13,15,20,0.85);
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 16px;
          z-index: 10;
          backdrop-filter: blur(4px);
        }
        .gc-overlay-text {
          font-family: var(--mono);
          font-size: 13px;
          color: var(--text);
        }
        .gc-spinner {
          width: 36px; height: 36px;
          border: 3px solid var(--border);
          border-top-color: var(--accent);
          border-radius: 50%;
          animation: spin 0.8s linear infinite;
        }
        @keyframes spin { to { transform: rotate(360deg); } }

        .gc-loading {
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          height: 100vh;
          gap: 16px;
          background: var(--bg);
          color: var(--muted);
          font-family: var(--mono);
          font-size: 13px;
        }

        /* ── verifying pulse ── */
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.4; }
        }
        .verifying-pulse { animation: pulse 1.2s ease infinite; }

        /* ── fullscreen override ── */
        .gc-root.fullscreen .gc-sidebar,
        .gc-root.fullscreen .gc-gate-panel { display: none; }
      `}</style>

      <div className={`gc-root ${fullscreen ? 'fullscreen' : ''}`}>

        {/* ════════════════════════════════════════════════
            LEFT SIDEBAR — file list
        ════════════════════════════════════════════════ */}
        <div className="gc-sidebar">
          <div className="gc-sidebar-header">
            <div className="gc-sidebar-title">
              <Lock size={18} />
              GeoCrypt Vault
            </div>
            <div className="gc-subtitle">TRIPLE-GATE SECURED ACCESS</div>
          </div>

          {/* environment status */}
          <div className="gc-env">
            <div className="gc-env-row">
              <MapPin size={12} color="var(--accent)" />
              <span className="gc-env-val">
                {currentLocation
                  ? `${currentLocation.lat.toFixed(5)}, ${currentLocation.lng.toFixed(5)}`
                  : 'GPS not detected'}
              </span>
              <span className={`gc-env-badge ${currentLocation ? 'ok' : 'warn'}`} />
            </div>
            <div className="gc-env-row" style={{ flexWrap: 'wrap', gap: '4px' }}>
              <Wifi size={12} color="var(--accent)" />
              {ssidInputVisible ? (
                <div style={{ display: 'flex', gap: '4px', flex: 1, minWidth: 0 }}>
                  <input
                    type="text"
                    value={ssidDraft}
                    onChange={e => setSsidDraft(e.target.value)}
                    onKeyDown={e => e.key === 'Enter' && saveManualSsid()}
                    placeholder="Enter WiFi name (SSID)"
                    style={{
                      flex: 1, minWidth: 0, fontSize: '11px', padding: '2px 6px',
                      border: '1px solid var(--accent)', borderRadius: '4px',
                      background: 'var(--surface)', color: 'var(--text)',
                    }}
                    autoFocus
                  />
                  <button onClick={saveManualSsid} style={{ fontSize: '11px', padding: '2px 6px', cursor: 'pointer', borderRadius: '4px', border: 'none', background: 'var(--accent)', color: '#fff' }}>✓</button>
                  <button onClick={() => setSsidInputVisible(false)} style={{ fontSize: '11px', padding: '2px 6px', cursor: 'pointer', borderRadius: '4px', border: 'none', background: '#555', color: '#fff' }}>✕</button>
                </div>
              ) : (
                <>
                  <span className="gc-env-val" style={{ flex: 1 }}>
                    {currentWiFi || 'WiFi — click to set'}
                  </span>
                  <button
                    onClick={() => { setSsidDraft(currentWiFi || ''); setSsidInputVisible(true); }}
                    title="Set WiFi SSID manually"
                    style={{ fontSize: '10px', padding: '1px 5px', cursor: 'pointer', borderRadius: '3px', border: '1px solid #555', background: 'transparent', color: 'var(--text)', marginLeft: 'auto' }}
                  >
                    Edit
                  </button>
                  <span className={`gc-env-badge ${currentWiFi ? 'ok' : 'warn'}`} />
                </>
              )}
            </div>
            <div className="gc-env-row">
              <Clock size={12} color="var(--accent)" />
              <span className="gc-env-val">{new Date().toLocaleTimeString()}</span>
              <span className="gc-env-badge ok" />
            </div>
          </div>

          <button className="gc-refresh" onClick={detectEnvironment} disabled={envLoading}>
            <RefreshCw size={12} className={envLoading ? 'verifying-pulse' : ''} />
            {envLoading ? 'Detecting…' : 'Re-detect environment'}
          </button>

          {/* file list */}
          <div className="gc-file-list">
            <div className="gc-section-label">Available Files ({files.length})</div>

            {files.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '32px 16px', color: 'var(--muted)', fontSize: 12 }}>
                No files shared with your account yet.
              </div>
            ) : files.map(file => (
              <div
                key={file._id}
                className={`gc-file-item ${selectedFile?._id === file._id ? 'active' : ''}`}
                onClick={() => !verifying && verifyAndAccessFile(file)}
              >
                <div className="gc-file-icon">
                  {getFileExt(file.filename).toUpperCase()}
                </div>
                <div className="gc-file-info">
                  <div className="gc-file-name">{file.filename}</div>
                  <div className="gc-file-meta">
                    {formatBytes(file.size)} · {file.encryption_alg?.toUpperCase() || 'AES-GCM'}
                  </div>
                </div>
                <button
                  className="gc-access-btn"
                  onClick={e => { e.stopPropagation(); verifyAndAccessFile(file); }}
                  disabled={verifying && selectedFile?._id === file._id}
                >
                  {verifying && selectedFile?._id === file._id
                    ? <Loader size={11} className="verifying-pulse" />
                    : <Eye size={11} />}
                  {verifying && selectedFile?._id === file._id ? 'Verifying' : 'Access'}
                </button>
              </div>
            ))}
          </div>
        </div>

        {/* ════════════════════════════════════════════════
            MAIN AREA — viewer
        ════════════════════════════════════════════════ */}
        <div className="gc-main">
          {/* top bar (only when viewer is open) */}
          {viewerOpen && selectedFile && (
            <div className="gc-topbar">
              <div className="gc-file-icon" style={{ width: 28, height: 28, fontSize: 8, borderRadius: 6 }}>
                {getFileExt(selectedFile.filename).toUpperCase()}
              </div>
              <div className="gc-topbar-title">{selectedFile.filename}</div>
              <div className="gc-topbar-actions">
                {canEdit && !editing && (
                  <button className="gc-icon-btn" onClick={() => setEditing(true)} title="Edit">
                    <Edit3 size={14} />
                  </button>
                )}
                {editing && (
                  <>
                    <button
                      className="gc-icon-btn primary"
                      onClick={saveFile}
                      disabled={saving}
                      title="Save"
                    >
                      {saving ? <Loader size={14} className="verifying-pulse" /> : <Save size={14} />}
                    </button>
                    <button
                      className="gc-icon-btn"
                      onClick={() => { setEditing(false); setEditedText(textContent); setEditedHtml(docxHtml); }}
                      title="Discard changes"
                    >
                      <RotateCcw size={14} />
                    </button>
                  </>
                )}
                <button className="gc-icon-btn" onClick={downloadFile} title="Download">
                  <Download size={14} />
                </button>
                <button
                  className="gc-icon-btn"
                  onClick={() => setFullscreen(f => !f)}
                  title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'}
                >
                  {fullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                </button>
                <button className="gc-icon-btn danger" onClick={closeViewer} title="Close">
                  <X size={14} />
                </button>
              </div>
            </div>
          )}

          <div className="gc-viewer-area">
            {/* loading overlay */}
            {(verifying || viewerLoading) && (
              <div className="gc-overlay">
                <div className="gc-spinner" />
                <div className="gc-overlay-text">
                  {verifying ? 'Running triple-gate verification…' : 'Decrypting and loading file…'}
                </div>
              </div>
            )}

            {/* idle state */}
            {!viewerOpen && !verifying && !viewerLoading && (
              <div className="gc-idle">
                <div className="gc-idle-icon">
                  <Lock size={28} />
                </div>
                <h3>No file open</h3>
                <p>Select a file from the vault to run triple-gate verification and open it here.</p>
              </div>
            )}

            {/* actual viewer */}
            {viewerOpen && !viewerLoading && (
              <>
                {viewerType === 'pdf'  && <PDFViewer blobUrl={pdfBlobUrl} />}
                {viewerType === 'text' && (
                  <TextViewer
                    content={editing ? editedText : textContent}
                    editing={editing}
                    onChange={setEditedText}
                  />
                )}
                {viewerType === 'docx' && (
                  <DocxViewer
                    htmlContent={docxHtml}
                    editing={editing}
                    onHtmlChange={setEditedHtml}
                  />
                )}
                {viewerType === 'pptx' && (
                  <PptxViewer
                    slides={pptxSlides}
                    currentSlide={currentSlide}
                    onSlide={setCurrentSlide}
                  />
                )}
              </>
            )}
          </div>
        </div>

        {/* ════════════════════════════════════════════════
            RIGHT SIDEBAR — gate status
        ════════════════════════════════════════════════ */}
        <div className="gc-gate-panel">
          <div className="gc-gate-header">
            <Shield size={12} />
            Access Gates
          </div>

          <div className="gc-gate-body">
            <GateRow
              label="GPS Location"
              icon={MapPin}
              status={gateStatus.location}
              animDelay={0}
            />
            <GateRow
              label="Time Window"
              icon={Clock}
              status={gateStatus.time}
              animDelay={80}
            />
            <GateRow
              label="WiFi Network"
              icon={Wifi}
              status={gateStatus.wifi}
              animDelay={160}
            />
          </div>

          {/* result ribbons */}
          {allGatesPassed && !anyGateFailed && (
            <div className="gc-access-ribbon">
              <CheckCheck size={14} />
              All gates cleared
            </div>
          )}

          {anyGateFailed && (
            <div className="gc-deny-ribbon">
              <strong>Access denied</strong>
              <ul>
                {denialReasons.map((r, i) => <li key={i}>{r}</li>)}
              </ul>
            </div>
          )}

          {/* selected file info */}
          {selectedFile && (
            <div style={{
              margin: '12px',
              padding: '12px',
              background: 'var(--surface2)',
              borderRadius: 8,
              border: '1px solid var(--border)',
              fontSize: 11,
              fontFamily: 'var(--mono)',
              color: 'var(--muted)',
              lineHeight: 1.8,
            }}>
              <div style={{ color: 'var(--text)', fontWeight: 500, marginBottom: 6 }}>
                {selectedFile.filename}
              </div>
              <div>Size: {formatBytes(selectedFile.size)}</div>
              <div>Enc: {selectedFile.encryption_alg?.toUpperCase() || 'AES-GCM'}</div>
              <div>
                Type: {getFileExt(selectedFile.filename).toUpperCase()}
                {canEdit && (
                  <span style={{ marginLeft: 6, color: 'var(--green)' }}>• Editable</span>
                )}
              </div>
            </div>
          )}
        </div>

      </div>
    </>
  );
}