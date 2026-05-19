import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  Upload, FileText, File, Trash2, Eye, X, Search,
  RefreshCw, AlertCircle, CheckCircle2, Loader2,
  ChevronLeft, ChevronRight, ZoomIn, ZoomOut,
  LayoutGrid, List, FolderOpen, Shield, Users,
  Download, Clock, HardDrive, FilePlus
} from 'lucide-react';
import * as mammoth from 'mammoth';
import { adminAPI } from '../../services/api';
import toast from 'react-hot-toast';

/* ── helpers ─────────────────────────────────────────────────────── */
function getExt(name = '') { return name.split('.').pop().toLowerCase(); }

function getViewerType(name = '') {
  const e = getExt(name);
  if (e === 'pdf')                   return 'pdf';
  if (['txt','md','csv'].includes(e)) return 'text';
  if (['docx','doc'].includes(e))     return 'docx';
  if (['pptx','ppt'].includes(e))     return 'pptx';
  return 'binary';
}

function formatBytes(b = 0) {
  if (!b) return '—';
  if (b < 1024)       return `${b} B`;
  if (b < 1024*1024)  return `${(b/1024).toFixed(1)} KB`;
  return `${(b/(1024*1024)).toFixed(1)} MB`;
}

function formatDate(d) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' });
}

const EXT_COLORS = {
  pdf:  '#e53e3e', docx:'#2b6cb0', doc:'#2b6cb0',
  pptx:'#dd6b20', ppt:'#dd6b20',
  txt: '#38a169', md: '#805ad5', csv:'#0891b2',
};
const EXT_BG = {
  pdf:  '#fff5f5', docx:'#ebf8ff', doc:'#ebf8ff',
  pptx:'#fffaf0', ppt:'#fffaf0',
  txt: '#f0fff4', md: '#faf5ff', csv:'#ecfeff',
};
function ExtBadge({ name }) {
  const e = getExt(name);
  return (
    <span style={{
      background: EXT_BG[e] || '#f7fafc',
      color: EXT_COLORS[e] || '#4a5568',
      fontFamily:'monospace', fontWeight:700,
      fontSize:'10px', padding:'2px 7px', borderRadius:4,
      border:`1px solid ${EXT_COLORS[e] || '#e2e8f0'}`,
      textTransform:'uppercase', letterSpacing:'0.05em',
    }}>{e || '?'}</span>
  );
}

/* ── Viewers ─────────────────────────────────────────────────────── */
function PDFViewer({ blobUrl }) {
  return (
    <iframe
      src={`${blobUrl}#toolbar=1&navpanes=1`}
      title="PDF"
      style={{ width:'100%', height:'100%', border:'none' }}
    />
  );
}

function TextViewer({ content }) {
  return (
    <pre style={{
      margin:0, padding:'24px', fontFamily:'monospace',
      fontSize:13, lineHeight:1.7, whiteSpace:'pre-wrap',
      wordBreak:'break-word', color:'#1a202c',
      height:'100%', overflowY:'auto', background:'#fafafa',
    }}>{content}</pre>
  );
}

function DocxViewer({ htmlContent }) {
  return (
    <div style={{ height:'100%', overflowY:'auto', background:'#f0f0f0', padding:'32px 0' }}>
      <div style={{
        maxWidth:800, margin:'0 auto', background:'white',
        boxShadow:'0 4px 24px rgba(0,0,0,0.12)',
        borderRadius:4, padding:'72px 80px', minHeight:1056,
      }}
        dangerouslySetInnerHTML={{ __html: htmlContent }}
      />
    </div>
  );
}

function PptxViewer({ slides, slideIndex, onSlide }) {
  if (!slides.length) return <div style={{padding:40,color:'#718096'}}>No slides found.</div>;
  const slide = slides[slideIndex];
  return (
    <div style={{ display:'flex', height:'100%', background:'#1a1a2e' }}>
      {/* Thumbnails */}
      <div style={{
        width:160, overflowY:'auto', background:'#0f0f1a',
        borderRight:'1px solid rgba(255,255,255,0.08)', padding:'12px 8px', flexShrink:0,
      }}>
        {slides.map((s, i) => (
          <div
            key={i}
            onClick={() => onSlide(i)}
            style={{
              cursor:'pointer', marginBottom:8, borderRadius:6,
              border: i === slideIndex ? '2px solid #63b3ed' : '2px solid transparent',
              background:'rgba(255,255,255,0.05)', padding:6,
              transition:'border-color 0.15s',
            }}
          >
            <div style={{ fontSize:10, color:'#a0aec0', textAlign:'center', marginBottom:4 }}>
              {i+1}
            </div>
            <div style={{
              background:'#fff', borderRadius:3, padding:6,
              fontSize:9, color:'#2d3748', lineHeight:1.4,
              maxHeight:60, overflow:'hidden',
            }}>
              {s.texts.slice(0,3).join(' · ') || '(empty)'}
            </div>
          </div>
        ))}
      </div>

      {/* Main slide */}
      <div style={{
        flex:1, display:'flex', flexDirection:'column',
        alignItems:'center', justifyContent:'center', padding:32,
      }}>
        <div style={{
          width:'100%', maxWidth:800, aspectRatio:'16/9',
          background:'white', borderRadius:8,
          boxShadow:'0 20px 60px rgba(0,0,0,0.5)', padding:'40px 48px',
          overflow:'hidden',
        }}>
          {slide.texts.map((t, i) => (
            <p key={i} style={{
              fontSize: i === 0 ? 22 : 14,
              fontWeight: i === 0 ? 700 : 400,
              color: i === 0 ? '#1a202c' : '#4a5568',
              marginBottom: i === 0 ? 16 : 6, lineHeight:1.5,
            }}>{t}</p>
          ))}
        </div>
        <div style={{ marginTop:16, display:'flex', gap:12, alignItems:'center' }}>
          <button
            onClick={() => onSlide(Math.max(0, slideIndex-1))}
            disabled={slideIndex === 0}
            style={{
              background:'rgba(255,255,255,0.1)', border:'none',
              borderRadius:6, padding:'6px 14px', color:'white',
              cursor: slideIndex === 0 ? 'not-allowed' : 'pointer',
              opacity: slideIndex === 0 ? 0.4 : 1,
            }}
          ><ChevronLeft size={16}/></button>
          <span style={{ color:'#a0aec0', fontSize:13 }}>
            {slideIndex+1} / {slides.length}
          </span>
          <button
            onClick={() => onSlide(Math.min(slides.length-1, slideIndex+1))}
            disabled={slideIndex === slides.length-1}
            style={{
              background:'rgba(255,255,255,0.1)', border:'none',
              borderRadius:6, padding:'6px 14px', color:'white',
              cursor: slideIndex === slides.length-1 ? 'not-allowed' : 'pointer',
              opacity: slideIndex === slides.length-1 ? 0.4 : 1,
            }}
          ><ChevronRight size={16}/></button>
        </div>
      </div>
    </div>
  );
}

/* ── Upload Modal ─────────────────────────────────────────────────── */
function UploadModal({ onClose, onSuccess }) {
  const [dragging, setDragging] = useState(false);
  const [file, setFile]         = useState(null);
  const [roles, setRoles]       = useState('employee,admin');
  const [progress, setProgress] = useState(0);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef();

  const handleDrop = (e) => {
    e.preventDefault(); setDragging(false);
    const f = e.dataTransfer.files[0];
    if (f) setFile(f);
  };

  const handleUpload = async () => {
    if (!file) return;
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      formData.append('allowed_roles', roles);

      await adminAPI.uploadFile(formData, (pct) => setProgress(pct));
      toast.success(`"${file.name}" uploaded and encrypted`);
      onSuccess();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div style={{
      position:'fixed', inset:0, background:'rgba(0,0,0,0.55)',
      display:'flex', alignItems:'center', justifyContent:'center',
      zIndex:1000, backdropFilter:'blur(4px)',
    }}>
      <div style={{
        background:'white', borderRadius:16, width:520,
        boxShadow:'0 32px 80px rgba(0,0,0,0.2)', overflow:'hidden',
      }}>
        {/* Header */}
        <div style={{
          padding:'20px 24px', display:'flex', alignItems:'center',
          justifyContent:'space-between', borderBottom:'1px solid #e2e8f0',
          background:'linear-gradient(135deg,#1a365d 0%,#2b6cb0 100%)',
        }}>
          <div style={{ display:'flex', alignItems:'center', gap:10 }}>
            <Shield size={20} color="white"/>
            <span style={{ color:'white', fontWeight:700, fontSize:16 }}>Upload Encrypted File</span>
          </div>
          <button onClick={onClose} style={{ background:'none', border:'none', cursor:'pointer', color:'rgba(255,255,255,0.7)' }}>
            <X size={20}/>
          </button>
        </div>

        <div style={{ padding:'24px' }}>
          {/* Drop zone */}
          <div
            onDragOver={e => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => inputRef.current.click()}
            style={{
              border: `2px dashed ${dragging ? '#2b6cb0' : file ? '#38a169' : '#cbd5e0'}`,
              borderRadius:12, padding:'36px 24px',
              textAlign:'center', cursor:'pointer',
              background: dragging ? '#ebf8ff' : file ? '#f0fff4' : '#f7fafc',
              transition:'all 0.2s',
            }}
          >
            <input ref={inputRef} type="file" hidden onChange={e => setFile(e.target.files[0])}
              accept=".pdf,.txt,.docx,.pptx,.md,.csv,.doc,.ppt" />
            {file ? (
              <>
                <CheckCircle2 size={32} color="#38a169" style={{ margin:'0 auto 12px' }}/>
                <div style={{ fontWeight:600, color:'#276749', fontSize:15 }}>{file.name}</div>
                <div style={{ color:'#718096', fontSize:13, marginTop:4 }}>{formatBytes(file.size)}</div>
              </>
            ) : (
              <>
                <FilePlus size={32} color="#a0aec0" style={{ margin:'0 auto 12px' }}/>
                <div style={{ fontWeight:600, color:'#4a5568' }}>Drop file here or click to browse</div>
                <div style={{ color:'#a0aec0', fontSize:13, marginTop:4 }}>PDF, DOCX, PPTX, TXT, CSV</div>
              </>
            )}
          </div>

          {/* Roles */}
          <div style={{ marginTop:20 }}>
            <label style={{ fontSize:13, fontWeight:600, color:'#4a5568', display:'block', marginBottom:6 }}>
              <Users size={14} style={{ verticalAlign:'middle', marginRight:5 }}/>
              Accessible by (comma-separated roles)
            </label>
            <input
              value={roles}
              onChange={e => setRoles(e.target.value)}
              placeholder="employee,admin"
              style={{
                width:'100%', padding:'10px 14px', borderRadius:8,
                border:'1.5px solid #e2e8f0', fontSize:14, outline:'none',
                fontFamily:'monospace',
              }}
            />
            <div style={{ fontSize:12, color:'#a0aec0', marginTop:4 }}>
              e.g. <code>employee,admin</code> — employees need triple-gate to access
            </div>
          </div>

          {/* Progress */}
          {uploading && (
            <div style={{ marginTop:16 }}>
              <div style={{
                height:6, background:'#e2e8f0', borderRadius:99, overflow:'hidden',
              }}>
                <div style={{
                  height:'100%', width:`${progress}%`,
                  background:'linear-gradient(90deg,#2b6cb0,#63b3ed)',
                  borderRadius:99, transition:'width 0.2s',
                }}/>
              </div>
              <div style={{ textAlign:'center', fontSize:12, color:'#718096', marginTop:6 }}>
                {progress < 100 ? `Uploading… ${progress}%` : 'Encrypting with AES-256-GCM…'}
              </div>
            </div>
          )}

          {/* Action */}
          <div style={{ display:'flex', gap:10, marginTop:24, justifyContent:'flex-end' }}>
            <button onClick={onClose} style={{
              padding:'10px 20px', borderRadius:8, border:'1.5px solid #e2e8f0',
              background:'white', cursor:'pointer', fontWeight:500, color:'#4a5568',
            }}>Cancel</button>
            <button
              onClick={handleUpload}
              disabled={!file || uploading}
              style={{
                padding:'10px 24px', borderRadius:8, border:'none',
                background: (!file || uploading) ? '#a0aec0' : 'linear-gradient(135deg,#1a365d,#2b6cb0)',
                color:'white', cursor: (!file || uploading) ? 'not-allowed' : 'pointer',
                fontWeight:600, display:'flex', alignItems:'center', gap:8,
              }}
            >
              {uploading ? <><Loader2 size={16} style={{ animation:'spin 1s linear infinite' }}/> Uploading…</> : <><Upload size={16}/> Upload & Encrypt</>}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── File Viewer Modal ────────────────────────────────────────────── */
function FileViewerModal({ file, onClose }) {
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState(null);
  const [blobUrl, setBlobUrl]   = useState(null);
  const [textContent, setText]  = useState('');
  const [htmlContent, setHtml]  = useState('');
  const [slides, setSlides]     = useState([]);
  const [slideIdx, setSlideIdx] = useState(0);
  const viewerType = getViewerType(file.filename || file.name || '');

  useEffect(() => {
    let url;
    (async () => {
      try {
        setLoading(true);
        const resp = await fetch(
          `http://localhost:8000/admin/stream-file/${file._id || file.id}`,
          { headers: { Authorization: `Bearer ${localStorage.getItem('token')}` } }
        );
        if (!resp.ok) throw new Error(`Server error ${resp.status}`);
        const blob = await resp.blob();

        if (viewerType === 'pdf') {
          url = URL.createObjectURL(blob);
          setBlobUrl(url);

        } else if (viewerType === 'text') {
          const txt = await blob.text();
          setText(txt);

        } else if (viewerType === 'docx') {
          const buf = await blob.arrayBuffer();
          const res = await mammoth.convertToHtml({ arrayBuffer: buf });
          setHtml(res.value);

        } else if (viewerType === 'pptx') {
          const JSZip = (await import('jszip')).default;
          const zip   = await JSZip.loadAsync(await blob.arrayBuffer());
          const parsed = [];
          const slideFiles = Object.keys(zip.files)
            .filter(n => n.match(/^ppt\/slides\/slide\d+\.xml$/))
            .sort((a, b) => {
              const na = parseInt(a.match(/\d+/)[0]);
              const nb = parseInt(b.match(/\d+/)[0]);
              return na - nb;
            });
          for (const sf of slideFiles) {
            const xml  = await zip.files[sf].async('text');
            const texts = [...xml.matchAll(/<a:t[^>]*>([^<]+)<\/a:t>/g)]
              .map(m => m[1].trim()).filter(Boolean);
            parsed.push({ texts });
          }
          setSlides(parsed);

        } else {
          setError(`Preview not available for this file type (.${getExt(file.filename || file.name || '')})`);
        }
      } catch (e) {
        setError(e.message || 'Failed to load file');
      } finally {
        setLoading(false);
      }
    })();
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [file, viewerType]);

  const fname = file.filename || file.name || 'file';

  return (
    <div style={{
      position:'fixed', inset:0, background:'rgba(0,0,0,0.7)',
      display:'flex', flexDirection:'column',
      zIndex:1100, backdropFilter:'blur(6px)',
    }}>
      {/* Toolbar */}
      <div style={{
        height:56, background:'#1a202c', display:'flex',
        alignItems:'center', padding:'0 20px', gap:12, flexShrink:0,
        borderBottom:'1px solid rgba(255,255,255,0.08)',
      }}>
        <div style={{
          background:'linear-gradient(135deg,#2b6cb0,#63b3ed)',
          borderRadius:6, padding:'4px 8px', display:'flex', alignItems:'center', gap:6,
        }}>
          <Shield size={14} color="white"/>
          <span style={{ color:'white', fontWeight:700, fontSize:12 }}>ADMIN VIEW</span>
        </div>
        <span style={{ color:'white', fontWeight:600, fontSize:14, flex:1 }}>{fname}</span>
        <ExtBadge name={fname}/>
        <span style={{ color:'#718096', fontSize:12 }}>{formatBytes(file.size_bytes)}</span>
        <button
          onClick={onClose}
          style={{
            background:'rgba(255,255,255,0.08)', border:'none',
            borderRadius:8, padding:'6px 14px', color:'white',
            cursor:'pointer', display:'flex', alignItems:'center', gap:6, fontSize:13,
          }}
        ><X size={14}/> Close</button>
      </div>

      {/* Viewer area */}
      <div style={{ flex:1, overflow:'hidden', position:'relative' }}>
        {loading && (
          <div style={{
            position:'absolute', inset:0, display:'flex',
            alignItems:'center', justifyContent:'center',
            background:'rgba(26,32,44,0.9)', flexDirection:'column', gap:16,
          }}>
            <Loader2 size={36} color="#63b3ed" style={{ animation:'spin 1s linear infinite' }}/>
            <span style={{ color:'#a0aec0', fontSize:14 }}>Decrypting file…</span>
          </div>
        )}
        {error && (
          <div style={{
            height:'100%', display:'flex', alignItems:'center',
            justifyContent:'center', flexDirection:'column', gap:12,
            background:'#1a202c',
          }}>
            <AlertCircle size={40} color="#fc8181"/>
            <span style={{ color:'#fc8181', fontWeight:600 }}>{error}</span>
          </div>
        )}
        {!loading && !error && (
          <>
            {viewerType === 'pdf'  && <PDFViewer blobUrl={blobUrl}/>}
            {viewerType === 'text' && <TextViewer content={textContent}/>}
            {viewerType === 'docx' && <DocxViewer htmlContent={htmlContent}/>}
            {viewerType === 'pptx' && <PptxViewer slides={slides} slideIndex={slideIdx} onSlide={setSlideIdx}/>}
          </>
        )}
      </div>
    </div>
  );
}

/* ── Main Component ───────────────────────────────────────────────── */
export default function AdminFileManagement() {
  const [files, setFiles]           = useState([]);
  const [loading, setLoading]       = useState(true);
  const [search, setSearch]         = useState('');
  const [viewMode, setViewMode]     = useState('grid');   // grid | list
  const [showUpload, setShowUpload] = useState(false);
  const [activeFile, setActiveFile] = useState(null);
  const [deleting, setDeleting]     = useState(null);

  const fetchFiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminAPI.getFiles();
      const raw = res.data?.files || res.data || [];
      setFiles(raw);
    } catch (e) {
      toast.error('Failed to load files');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchFiles(); }, [fetchFiles]);

  const handleDelete = async (file) => {
    const id = file._id || file.id;
    if (!window.confirm(`Delete "${file.filename || file.name}"? This cannot be undone.`)) return;
    setDeleting(id);
    try {
      await adminAPI.deleteFile(id);
      toast.success('File deleted');
      fetchFiles();
    } catch (e) {
      toast.error(e.response?.data?.detail || 'Delete failed');
    } finally {
      setDeleting(null);
    }
  };

  const filtered = files.filter(f => {
    const name = (f.filename || f.name || '').toLowerCase();
    return name.includes(search.toLowerCase());
  });

  const totalSize = files.reduce((s, f) => s + (f.size_bytes || 0), 0);

  return (
    <div style={{ height:'100%', display:'flex', flexDirection:'column', fontFamily:'system-ui,sans-serif' }}>

      {/* ── Page Header ─────────────────────────────────────── */}
      <div style={{
        background:'linear-gradient(135deg,#1a365d 0%,#2b6cb0 100%)',
        padding:'28px 32px 24px', flexShrink:0,
      }}>
        <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
          <div>
            <div style={{ display:'flex', alignItems:'center', gap:10, marginBottom:6 }}>
              <Shield size={22} color="white"/>
              <h1 style={{ margin:0, color:'white', fontWeight:800, fontSize:22, letterSpacing:'-0.02em' }}>
                File Management
              </h1>
            </div>
            <p style={{ margin:0, color:'rgba(255,255,255,0.65)', fontSize:13 }}>
              Manage encrypted files — upload, preview, and control access
            </p>
          </div>
          <button
            onClick={() => setShowUpload(true)}
            style={{
              background:'rgba(255,255,255,0.15)', border:'1.5px solid rgba(255,255,255,0.3)',
              borderRadius:10, padding:'11px 22px', color:'white', cursor:'pointer',
              fontWeight:700, fontSize:14, display:'flex', alignItems:'center', gap:8,
              backdropFilter:'blur(8px)', transition:'background 0.2s',
            }}
            onMouseEnter={e => e.target.style.background='rgba(255,255,255,0.25)'}
            onMouseLeave={e => e.target.style.background='rgba(255,255,255,0.15)'}
          >
            <Upload size={16}/> Upload File
          </button>
        </div>

        {/* Stats row */}
        <div style={{ display:'flex', gap:20, marginTop:20 }}>
          {[
            { icon: FolderOpen, label:'Total Files', value: files.length },
            { icon: HardDrive,  label:'Total Size',  value: formatBytes(totalSize) },
            { icon: Shield,     label:'Encrypted',   value: files.length + ' / ' + files.length },
          ].map(({ icon: Icon, label, value }) => (
            <div key={label} style={{
              background:'rgba(255,255,255,0.1)', borderRadius:10,
              padding:'10px 18px', backdropFilter:'blur(8px)',
              border:'1px solid rgba(255,255,255,0.15)',
            }}>
              <div style={{ display:'flex', alignItems:'center', gap:6, marginBottom:4 }}>
                <Icon size={13} color="rgba(255,255,255,0.7)"/>
                <span style={{ color:'rgba(255,255,255,0.6)', fontSize:11, textTransform:'uppercase', letterSpacing:'0.05em' }}>{label}</span>
              </div>
              <span style={{ color:'white', fontWeight:700, fontSize:18 }}>{value}</span>
            </div>
          ))}
        </div>
      </div>

      {/* ── Toolbar ─────────────────────────────────────────── */}
      <div style={{
        padding:'14px 32px', background:'white', borderBottom:'1px solid #e2e8f0',
        display:'flex', alignItems:'center', gap:12, flexShrink:0,
        boxShadow:'0 1px 3px rgba(0,0,0,0.04)',
      }}>
        <div style={{ position:'relative', flex:1, maxWidth:360 }}>
          <Search size={15} color="#a0aec0" style={{ position:'absolute', left:12, top:'50%', transform:'translateY(-50%)' }}/>
          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search files…"
            style={{
              width:'100%', padding:'9px 12px 9px 36px',
              border:'1.5px solid #e2e8f0', borderRadius:8,
              fontSize:14, outline:'none', background:'#f7fafc',
            }}
          />
        </div>
        <button
          onClick={fetchFiles}
          style={{
            background:'none', border:'1.5px solid #e2e8f0', borderRadius:8,
            padding:'8px 12px', cursor:'pointer', color:'#4a5568',
            display:'flex', alignItems:'center', gap:6, fontSize:13,
          }}
        ><RefreshCw size={14}/> Refresh</button>
        <div style={{ display:'flex', border:'1.5px solid #e2e8f0', borderRadius:8, overflow:'hidden' }}>
          {[['grid', LayoutGrid], ['list', List]].map(([mode, Icon]) => (
            <button key={mode} onClick={() => setViewMode(mode)} style={{
              padding:'8px 12px', border:'none', cursor:'pointer',
              background: viewMode === mode ? '#ebf8ff' : 'white',
              color: viewMode === mode ? '#2b6cb0' : '#718096',
              borderRight: mode === 'grid' ? '1.5px solid #e2e8f0' : 'none',
            }}><Icon size={15}/></button>
          ))}
        </div>
        <span style={{ color:'#a0aec0', fontSize:13 }}>{filtered.length} file{filtered.length !== 1 ? 's' : ''}</span>
      </div>

      {/* ── File List ────────────────────────────────────────── */}
      <div style={{ flex:1, overflowY:'auto', padding:'24px 32px', background:'#f7fafc' }}>
        {loading ? (
          <div style={{ display:'flex', alignItems:'center', justifyContent:'center', paddingTop:80, gap:12, flexDirection:'column' }}>
            <Loader2 size={32} color="#2b6cb0" style={{ animation:'spin 1s linear infinite' }}/>
            <span style={{ color:'#718096' }}>Loading files…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div style={{ textAlign:'center', paddingTop:80 }}>
            <FolderOpen size={56} color="#cbd5e0" style={{ margin:'0 auto 16px' }}/>
            <div style={{ fontWeight:600, color:'#718096', fontSize:16 }}>
              {search ? 'No files match your search' : 'No files uploaded yet'}
            </div>
            {!search && (
              <button onClick={() => setShowUpload(true)} style={{
                marginTop:20, padding:'10px 24px', background:'#2b6cb0',
                border:'none', borderRadius:8, color:'white',
                cursor:'pointer', fontWeight:600, fontSize:14,
              }}>Upload First File</button>
            )}
          </div>
        ) : viewMode === 'grid' ? (
          <div style={{
            display:'grid',
            gridTemplateColumns:'repeat(auto-fill, minmax(240px, 1fr))',
            gap:16,
          }}>
            {filtered.map(f => <FileCard key={f._id || f.id} file={f} onView={setActiveFile} onDelete={handleDelete} deleting={deleting}/>)}
          </div>
        ) : (
          <div style={{ display:'flex', flexDirection:'column', gap:2 }}>
            <div style={{
              display:'grid', gridTemplateColumns:'1fr 80px 120px 150px 110px',
              padding:'8px 16px', fontSize:11, fontWeight:700,
              color:'#a0aec0', textTransform:'uppercase', letterSpacing:'0.06em',
            }}>
              <span>Name</span><span>Type</span><span>Size</span><span>Uploaded</span><span style={{textAlign:'right'}}>Actions</span>
            </div>
            {filtered.map(f => <FileRow key={f._id || f.id} file={f} onView={setActiveFile} onDelete={handleDelete} deleting={deleting}/>)}
          </div>
        )}
      </div>

      {/* Modals */}
      {showUpload && <UploadModal onClose={() => setShowUpload(false)} onSuccess={fetchFiles}/>}
      {activeFile  && <FileViewerModal file={activeFile} onClose={() => setActiveFile(null)}/>}

      <style>{`
        @keyframes spin { from { transform:rotate(0deg); } to { transform:rotate(360deg); } }
      `}</style>
    </div>
  );
}

/* ── Grid Card ───────────────────────────────────────────────────── */
function FileCard({ file, onView, onDelete, deleting }) {
  const name  = file.filename || file.name || 'Unnamed';
  const ext   = getExt(name);
  const id    = file._id || file.id;
  const isDel = deleting === id;

  return (
    <div style={{
      background:'white', borderRadius:12,
      border:'1.5px solid #e2e8f0',
      boxShadow:'0 1px 4px rgba(0,0,0,0.04)',
      overflow:'hidden', transition:'transform 0.15s, box-shadow 0.15s',
      cursor:'pointer',
    }}
      onMouseEnter={e => { e.currentTarget.style.transform='translateY(-2px)'; e.currentTarget.style.boxShadow='0 8px 24px rgba(0,0,0,0.1)'; }}
      onMouseLeave={e => { e.currentTarget.style.transform=''; e.currentTarget.style.boxShadow='0 1px 4px rgba(0,0,0,0.04)'; }}
    >
      {/* Preview strip */}
      <div style={{
        height:88,
        background: EXT_BG[ext] || '#f7fafc',
        display:'flex', alignItems:'center', justifyContent:'center',
        borderBottom:'1px solid #e2e8f0',
        position:'relative',
      }}>
        <FileText size={36} color={EXT_COLORS[ext] || '#a0aec0'}/>
        <div style={{ position:'absolute', top:8, right:8 }}>
          <ExtBadge name={name}/>
        </div>
        <div style={{
          position:'absolute', top:8, left:8,
          background:'rgba(0,0,0,0.12)', borderRadius:4,
          padding:'2px 6px', fontSize:10, color:'rgba(0,0,0,0.5)',
        }}>
          <Shield size={9} style={{ verticalAlign:'middle', marginRight:3 }}/>ENCRYPTED
        </div>
      </div>

      {/* Info */}
      <div style={{ padding:'12px 14px' }}>
        <div style={{
          fontWeight:600, fontSize:13, color:'#1a202c',
          whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
          marginBottom:4,
        }} title={name}>{name}</div>
        <div style={{ display:'flex', gap:12, fontSize:11, color:'#a0aec0' }}>
          <span><HardDrive size={10} style={{ verticalAlign:'middle' }}/> {formatBytes(file.size_bytes)}</span>
          <span><Clock size={10} style={{ verticalAlign:'middle' }}/> {formatDate(file.created_at)}</span>
        </div>
        {file.allowed_roles?.length > 0 && (
          <div style={{ marginTop:6, display:'flex', gap:4, flexWrap:'wrap' }}>
            {file.allowed_roles.map(r => (
              <span key={r} style={{
                background:'#ebf8ff', color:'#2b6cb0',
                fontSize:10, padding:'1px 6px', borderRadius:10,
                fontWeight:600, border:'1px solid #bee3f8',
              }}>{r}</span>
            ))}
          </div>
        )}
      </div>

      {/* Actions */}
      <div style={{
        padding:'10px 14px', borderTop:'1px solid #f0f0f0',
        display:'flex', gap:8,
      }}>
        <button
          onClick={() => onView(file)}
          style={{
            flex:1, padding:'7px', borderRadius:7, border:'none',
            background:'#ebf8ff', color:'#2b6cb0', cursor:'pointer',
            fontWeight:600, fontSize:12, display:'flex', alignItems:'center', justifyContent:'center', gap:5,
          }}
        ><Eye size={13}/> View</button>
        <button
          onClick={() => onDelete(file)}
          disabled={isDel}
          style={{
            padding:'7px 10px', borderRadius:7, border:'none',
            background:'#fff5f5', color:'#e53e3e', cursor: isDel ? 'not-allowed' : 'pointer',
            display:'flex', alignItems:'center', justifyContent:'center',
            opacity: isDel ? 0.5 : 1,
          }}
        >
          {isDel ? <Loader2 size={13} style={{ animation:'spin 1s linear infinite' }}/> : <Trash2 size={13}/>}
        </button>
      </div>
    </div>
  );
}

/* ── List Row ────────────────────────────────────────────────────── */
function FileRow({ file, onView, onDelete, deleting }) {
  const name  = file.filename || file.name || 'Unnamed';
  const id    = file._id || file.id;
  const isDel = deleting === id;

  return (
    <div style={{
      display:'grid', gridTemplateColumns:'1fr 80px 120px 150px 110px',
      padding:'11px 16px', background:'white', borderRadius:8,
      border:'1px solid #e2e8f0', alignItems:'center',
      transition:'background 0.1s',
    }}
      onMouseEnter={e => e.currentTarget.style.background='#f7fafc'}
      onMouseLeave={e => e.currentTarget.style.background='white'}
    >
      <div style={{ display:'flex', alignItems:'center', gap:10, minWidth:0 }}>
        <FileText size={18} color={EXT_COLORS[getExt(name)] || '#a0aec0'}/>
        <span style={{
          fontWeight:500, fontSize:13, color:'#1a202c',
          whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis',
        }}>{name}</span>
      </div>
      <ExtBadge name={name}/>
      <span style={{ fontSize:12, color:'#718096' }}>{formatBytes(file.size_bytes)}</span>
      <span style={{ fontSize:12, color:'#718096' }}>{formatDate(file.created_at)}</span>
      <div style={{ display:'flex', gap:6, justifyContent:'flex-end' }}>
        <button onClick={() => onView(file)} style={{
          padding:'5px 10px', borderRadius:6, border:'1px solid #bee3f8',
          background:'#ebf8ff', color:'#2b6cb0', cursor:'pointer',
          fontSize:12, display:'flex', alignItems:'center', gap:4,
        }}><Eye size={12}/> View</button>
        <button onClick={() => onDelete(file)} disabled={isDel} style={{
          padding:'5px 8px', borderRadius:6, border:'1px solid #feb2b2',
          background:'#fff5f5', color:'#e53e3e', cursor: isDel ? 'not-allowed' : 'pointer',
          display:'flex', alignItems:'center', opacity: isDel ? 0.5 : 1,
        }}>
          {isDel ? <Loader2 size={12} style={{ animation:'spin 1s linear infinite' }}/> : <Trash2 size={12}/>}
        </button>
      </div>
    </div>
  );
}
