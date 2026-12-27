use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

pub struct PrintJobStore {
    jobs: Mutex<HashMap<String, String>>,
    seq: AtomicU64,
}

impl PrintJobStore {
    pub fn new() -> Self {
        Self {
            jobs: Mutex::new(HashMap::new()),
            seq: AtomicU64::new(0),
        }
    }

    pub fn insert(&self, html: String) -> String {
        let id = self.seq.fetch_add(1, Ordering::Relaxed) + 1;
        let key = format!("pdf-{id}");
        if let Ok(mut map) = self.jobs.lock() {
            map.insert(key.clone(), html);
        }
        key
    }

    pub fn get(&self, key: &str) -> Option<String> {
        self.jobs.lock().ok().and_then(|map| map.get(key).cloned())
    }

    pub fn remove(&self, key: &str) {
        if let Ok(mut map) = self.jobs.lock() {
            map.remove(key);
        }
    }
}

pub fn print_protocol_url(job_id: &str) -> Result<tauri::WebviewUrl, String> {
    #[cfg(target_os = "windows")]
    let raw = format!("http://daylog-print.localhost/{job_id}");
    #[cfg(not(target_os = "windows"))]
    let raw = format!("daylog-print://localhost/{job_id}");

    let parsed = raw
        .parse()
        .map_err(|e| format!("URL interna de impressão inválida: {e}"))?;

    #[cfg(target_os = "windows")]
    {
        Ok(tauri::WebviewUrl::External(parsed))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(tauri::WebviewUrl::CustomProtocol(parsed))
    }
}

fn ensure_parent_dir(dest_path: &Path) -> Result<(), String> {
    if let Some(parent) = dest_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Falha ao criar pasta de destino do PDF: {e}"))?;
        }
    }
    Ok(())
}

pub fn verify_pdf_file(path: &Path) -> Result<(), String> {
    let bytes = fs::read(path).map_err(|e| format!("Arquivo PDF não foi gravado: {e}"))?;
    if bytes.len() < 8 || !bytes.starts_with(b"%PDF-") {
        return Err("O arquivo PDF gerado está vazio ou inválido.".to_string());
    }
    Ok(())
}

/// Exporta HTML completo para PDF no caminho escolhido pelo usuário.
/// Retorna `"saved"` quando o arquivo PDF foi salvo diretamente em `dest_path`,
/// ou `"print_dialog"` quando abriu uma janela de impressão nativa como fallback.
pub async fn export_html_to_pdf(
    app: &tauri::AppHandle,
    store: &PrintJobStore,
    html: String,
    dest_path: PathBuf,
) -> Result<String, String> {
    ensure_parent_dir(&dest_path)?;

    #[cfg(target_os = "macos")]
    {
        macos::export_pdf_via_wkwebview(app, store, html, dest_path).await?;
        Ok("saved".to_string())
    }

    #[cfg(not(target_os = "macos"))]
    {
        non_macos::export_pdf_cross_platform(app, store, html, dest_path).await
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{print_protocol_url, verify_pdf_file, PrintJobStore};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, Bool, NSObject, ProtocolObject};
    use objc2::{define_class, msg_send, sel, AnyThread, DefinedClass, MainThreadOnly};
    use objc2_app_kit::{
        NSPrintInfo, NSPrintInfoAttributeKey, NSPrintJobDisposition, NSPrintJobSavingURL,
        NSPrintOperation, NSPrintSaveJob, NSPrintingPaginationMode, NSWindow,
    };
    use objc2_foundation::{
        MainThreadMarker, NSMutableDictionary, NSObjectProtocol, NSSize, NSString, NSURL,
    };
    use objc2_web_kit::WKWebView;
    use std::cell::RefCell;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use std::sync::{mpsc, Arc, Mutex};
    use std::time::Duration;
    use tauri::webview::PageLoadEvent;
    use tauri::WebviewWindowBuilder;

    static DELEGATE_SEQ: AtomicUsize = AtomicUsize::new(1);

    thread_local! {
        static ACTIVE_DELEGATES: RefCell<HashMap<usize, Retained<PdfPrintDelegate>>> =
            RefCell::new(HashMap::new());
    }

    struct PdfPrintDelegateIvars {
        tx: Mutex<Option<mpsc::Sender<Result<(), String>>>>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = PdfPrintDelegateIvars]
        struct PdfPrintDelegate;

        unsafe impl NSObjectProtocol for PdfPrintDelegate {}

        impl PdfPrintDelegate {
            #[unsafe(method(printOperationDidRun:success:contextInfo:))]
            fn print_operation_did_run(
                &self,
                _print_operation: *mut NSPrintOperation,
                success: Bool,
                context_info: *mut c_void,
            ) {
                let token = context_info as usize;
                let result = if success.as_bool() {
                    Ok(())
                } else {
                    Err("O WebKit do macOS não conseguiu finalizar a exportação do PDF.".to_string())
                };
                if let Ok(mut guard) = self.ivars().tx.lock() {
                    if let Some(tx) = guard.take() {
                        let _ = tx.send(result);
                    }
                }
                ACTIVE_DELEGATES.with(|map| {
                    map.borrow_mut().remove(&token);
                });
            }
        }
    );

    impl PdfPrintDelegate {
        fn new(mtm: MainThreadMarker, tx: mpsc::Sender<Result<(), String>>) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(PdfPrintDelegateIvars {
                tx: Mutex::new(Some(tx)),
            });
            unsafe { msg_send![super(this), init] }
        }
    }

    pub fn start_print_operation_on_wkwebview(
        wk_webview: &WKWebView,
        ns_window: &NSWindow,
        dest_path: &PathBuf,
        tx: mpsc::Sender<Result<(), String>>,
    ) {
        let Some(mtm) = MainThreadMarker::new() else {
            let _ = tx.send(Err("Operação de PDF precisa executar na thread principal.".to_string()));
            return;
        };

        unsafe {
            let dict = NSMutableDictionary::<NSPrintInfoAttributeKey, AnyObject>::new();
            let save_job_obj: &AnyObject = &*(NSPrintSaveJob as *const NSString as *const AnyObject);
            dict.setObject_forKey(save_job_obj, ProtocolObject::from_ref(NSPrintJobDisposition));

            let dest_str = dest_path.to_string_lossy();
            let file_url = NSURL::fileURLWithPath(&NSString::from_str(&dest_str));
            let file_url_obj: &AnyObject = &*(&*file_url as *const NSURL as *const AnyObject);
            dict.setObject_forKey(file_url_obj, ProtocolObject::from_ref(NSPrintJobSavingURL));

            let print_info = NSPrintInfo::initWithDictionary(NSPrintInfo::alloc(), &dict);
            // A4 (210mm x 297mm em pontos PostScript)
            print_info.setPaperSize(NSSize::new(595.28, 841.89));
            print_info.setTopMargin(36.0);
            print_info.setBottomMargin(36.0);
            print_info.setLeftMargin(36.0);
            print_info.setRightMargin(36.0);
            print_info.setHorizontalPagination(NSPrintingPaginationMode::Fit);
            print_info.setVerticalPagination(NSPrintingPaginationMode::Automatic);
            print_info.setHorizontallyCentered(true);
            print_info.setVerticallyCentered(false);

            let print_op = wk_webview.printOperationWithPrintInfo(&print_info);
            print_op.setShowsPrintPanel(false);
            print_op.setShowsProgressPanel(false);
            print_op.setCanSpawnSeparateThread(true);

            let token = DELEGATE_SEQ.fetch_add(1, Ordering::Relaxed);
            let delegate = PdfPrintDelegate::new(mtm, tx);
            let delegate_ref: &AnyObject =
                &*(&*delegate as *const PdfPrintDelegate as *const AnyObject);

            ACTIVE_DELEGATES.with(|map| {
                map.borrow_mut().insert(token, delegate.clone());
            });

            print_op.runOperationModalForWindow_delegate_didRunSelector_contextInfo(
                ns_window,
                Some(delegate_ref),
                Some(sel!(printOperationDidRun:success:contextInfo:)),
                token as *mut c_void,
            );
        }
    }

    pub async fn export_pdf_via_wkwebview(
        app: &tauri::AppHandle,
        store: &PrintJobStore,
        html: String,
        dest_path: PathBuf,
    ) -> Result<(), String> {
        let job_id = store.insert(html);
        let url = match print_protocol_url(&job_id) {
            Ok(u) => u,
            Err(e) => {
                store.remove(&job_id);
                return Err(e);
            }
        };

        let (tx, rx) = mpsc::channel::<Result<(), String>>();
        let triggered = Arc::new(AtomicBool::new(false));
        let dest_for_load = dest_path.clone();
        let tx_for_load = tx.clone();

        let window_res = WebviewWindowBuilder::new(app, &job_id, url)
            .title("Daylog PDF")
            .inner_size(794.0, 1123.0)
            .visible(false)
            .decorations(false)
            .skip_taskbar(true)
            .on_page_load(move |win, payload| {
                if payload.event() != PageLoadEvent::Finished {
                    return;
                }
                if triggered.swap(true, Ordering::SeqCst) {
                    return;
                }

                let dest_clone = dest_for_load.clone();
                let tx_clone = tx_for_load.clone();
                let err_tx = tx_for_load.clone();
                if let Err(e) = win.with_webview(move |platform_webview| unsafe {
                    let wk_webview = &*(platform_webview.inner() as *const WKWebView);
                    let ns_window = &*(platform_webview.ns_window() as *const NSWindow);
                    start_print_operation_on_wkwebview(wk_webview, ns_window, &dest_clone, tx_clone);
                }) {
                    let _ = err_tx.send(Err(format!("Falha ao acessar WebView para PDF: {e}")));
                }
            })
            .build();

        let win = match window_res {
            Ok(w) => w,
            Err(e) => {
                store.remove(&job_id);
                return Err(format!("Falha ao inicializar renderizador de PDF: {e}"));
            }
        };

        let wait_result = tauri::async_runtime::spawn_blocking(move || {
            rx.recv_timeout(Duration::from_secs(30))
                .map_err(|_| "Tempo esgotado ao gerar o arquivo PDF.".to_string())?
        })
        .await
        .map_err(|e| format!("Falha interna ao aguardar geração do PDF: {e}"))?;

        store.remove(&job_id);
        let _ = win.destroy();

        wait_result?;
        verify_pdf_file(&dest_path)
    }
}

#[cfg(not(target_os = "macos"))]
mod non_macos {
    use super::{print_protocol_url, verify_pdf_file, PrintJobStore};
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use tauri::webview::PageLoadEvent;
    use tauri::WebviewWindowBuilder;

    fn file_url_for_path(path: &Path) -> String {
        let abs = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        let raw = abs.to_string_lossy().replace('\\', "/");
        let cleaned = raw.strip_prefix("//?/").unwrap_or(&raw);
        if cleaned.starts_with('/') {
            format!("file://{cleaned}")
        } else {
            format!("file:///{cleaned}")
        }
    }

    fn candidate_headless_browsers() -> Vec<String> {
        #[cfg(target_os = "windows")]
        {
            let mut list = vec![
                "msedge".to_string(),
                "chrome".to_string(),
                r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe".to_string(),
                r"C:\Program Files\Microsoft\Edge\Application\msedge.exe".to_string(),
                r"C:\Program Files\Google\Chrome\Application\chrome.exe".to_string(),
                r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe".to_string(),
            ];
            if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
                list.push(format!(r"{local_app}\Microsoft\Edge\Application\msedge.exe"));
                list.push(format!(r"{local_app}\Google\Chrome\Application\chrome.exe"));
            }
            list
        }

        #[cfg(not(target_os = "windows"))]
        {
            vec![
                "google-chrome".to_string(),
                "chromium".to_string(),
                "chromium-browser".to_string(),
                "microsoft-edge".to_string(),
                "brave-browser".to_string(),
            ]
        }
    }

    fn try_headless_browser_pdf(html: &str, dest_path: &Path) -> Result<bool, String> {
        let tmp_dir = std::env::temp_dir();
        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let tmp_html = tmp_dir.join(format!("daylog-report-{stamp}.html"));
        fs::write(&tmp_html, html)
            .map_err(|e| format!("Falha ao preparar HTML temporário para PDF: {e}"))?;

        let file_url = file_url_for_path(&tmp_html);
        let pdf_arg = format!("--print-to-pdf={}", dest_path.to_string_lossy());
        let mut exported = false;

        for bin in candidate_headless_browsers() {
            let status = Command::new(&bin)
                .args([
                    "--headless",
                    "--disable-gpu",
                    "--no-sandbox",
                    "--no-pdf-header-footer",
                    &pdf_arg,
                    &file_url,
                ])
                .status();

            if let Ok(st) = status {
                if st.success() && verify_pdf_file(dest_path).is_ok() {
                    exported = true;
                    break;
                }
            }
        }

        if !exported {
            if let Ok(st) = Command::new("wkhtmltopdf")
                .args([
                    "--enable-local-file-access",
                    &tmp_html.to_string_lossy(),
                    &dest_path.to_string_lossy(),
                ])
                .status()
            {
                if st.success() && verify_pdf_file(dest_path).is_ok() {
                    exported = true;
                }
            }
        }

        let _ = fs::remove_file(&tmp_html);
        Ok(exported)
    }

    pub async fn export_pdf_cross_platform(
        app: &tauri::AppHandle,
        store: &PrintJobStore,
        html: String,
        dest_path: PathBuf,
    ) -> Result<String, String> {
        let html_clone = html.clone();
        let dest_clone = dest_path.clone();
        let headless_ok = tauri::async_runtime::spawn_blocking(move || {
            try_headless_browser_pdf(&html_clone, &dest_clone)
        })
        .await
        .map_err(|e| format!("Falha interna ao gerar PDF: {e}"))??;

        if headless_ok {
            return Ok("saved".to_string());
        }

        // Fallback: abre janela dedicada com o relatório e aciona o diálogo nativo de impressão
        let job_id = store.insert(html);
        let url = match print_protocol_url(&job_id) {
            Ok(u) => u,
            Err(e) => {
                store.remove(&job_id);
                return Err(e);
            }
        };

        let triggered = Arc::new(AtomicBool::new(false));
        let win = WebviewWindowBuilder::new(app, &job_id, url)
            .title("Daylog — Imprimir / Salvar PDF")
            .inner_size(860.0, 960.0)
            .visible(true)
            .on_page_load(move |win, payload| {
                if payload.event() == PageLoadEvent::Finished
                    && !triggered.swap(true, Ordering::SeqCst)
                {
                    let _ = win.print();
                }
            })
            .build()
            .map_err(|e| {
                store.remove(&job_id);
                format!("Falha ao abrir janela de impressão: {e}")
            })?;

        let _ = win.set_focus();
        Ok("print_dialog".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn print_job_store_lifecycle() {
        let store = PrintJobStore::new();
        let id = store.insert("<html><body>ok</body></html>".into());
        assert!(id.starts_with("pdf-"));
        assert_eq!(
            store.get(&id).as_deref(),
            Some("<html><body>ok</body></html>")
        );
        store.remove(&id);
        assert!(store.get(&id).is_none());
    }

    #[test]
    fn verify_pdf_file_validates_header() {
        let dir = tempdir().unwrap();
        let bad = dir.path().join("bad.pdf");
        fs::write(&bad, b"not a pdf").unwrap();
        assert!(verify_pdf_file(&bad).is_err());

        let good = dir.path().join("good.pdf");
        fs::write(&good, b"%PDF-1.4\n%%EOF\n").unwrap();
        assert!(verify_pdf_file(&good).is_ok());
    }
}
