import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  AppBar,
  Box,
  Button,
  CircularProgress,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Snackbar,
  Stack,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/Delete';
import DownloadIcon from '@mui/icons-material/Download';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';

const DATABASE_NAME = 'mui-file-storage';
const STORE_NAME = 'files';

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('This browser does not support local file storage.'));
      return;
    }

    const request = window.indexedDB.open(DATABASE_NAME, 1);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Could not open local storage.'));
    request.onblocked = () => reject(new Error('Local storage is blocked by another browser tab. Close other tabs and try again.'));
  });
}

async function readSavedFiles() {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();

    request.onsuccess = () => {
      const records = request.result || [];
      records.sort((a, b) => b.addedAt - a.addedAt);
      resolve(records);
    };

    request.onerror = () => reject(request.error || new Error('Could not read saved files.'));
    transaction.oncomplete = () => database.close();
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not read saved files.'));
    };
  });
}

async function saveFiles(records) {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);

    records.forEach((record) => store.put(record));

    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not save these files.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Saving was cancelled.'));
    };
  });
}

async function removeSavedFile(id) {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);

    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not delete this file.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Deleting was cancelled.'));
    };
  });
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';

  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const unitIndex = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const amount = bytes / (1024 ** unitIndex);

  return `${amount.toFixed(unitIndex === 0 ? 0 : 1)} ${units[unitIndex]}`;
}

function formatDate(timestamp) {
  if (!timestamp) return '—';

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp));
}

function fileType(name, mimeType) {
  if (mimeType) {
    const readableType = mimeType.split('/').pop()?.replace('vnd.', '').replaceAll('-', ' ');
    if (readableType) return readableType.toUpperCase();
  }

  const extension = name.includes('.') ? name.split('.').pop() : '';
  return extension ? `${extension.toUpperCase()} FILE` : 'FILE';
}

const TEXT_FILE_EXTENSIONS = new Set([
  'txt', 'text', 'md', 'markdown', 'csv', 'tsv', 'json', 'jsonl',
  'xml', 'html', 'htm', 'css', 'scss', 'less', 'js', 'jsx', 'mjs',
  'cjs', 'ts', 'tsx', 'py', 'java', 'c', 'h', 'cpp', 'hpp', 'cs',
  'sql', 'yaml', 'yml', 'toml', 'ini', 'conf', 'log', 'sh', 'bash',
  'bat', 'ps1', 'env', 'svg', 'properties', 'gitignore',
]);

function isPreviewableTextFile(file) {
  const mimeType = (file.type || '').toLowerCase();
  const textMimeTypes = new Set([
    'application/json',
    'application/ld+json',
    'application/javascript',
    'application/xml',
    'application/yaml',
    'application/x-yaml',
    'application/sql',
    'application/typescript',
    'application/x-sh',
    'image/svg+xml',
  ]);

  if (mimeType.startsWith('text/') || textMimeTypes.has(mimeType)) {
    return true;
  }

  const extension = file.name.split('.').pop()?.toLowerCase();
  return TEXT_FILE_EXTENSIONS.has(extension);
}

function App() {
  const inputRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [previewFile, setPreviewFile] = useState(null);
  const [previewText, setPreviewText] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'success' });

  useEffect(() => {
    let active = true;

    readSavedFiles()
      .then((savedFiles) => {
        if (active) setFiles(savedFiles);
      })
      .catch((error) => {
        if (active) setStorageError(error.message || 'Local storage is unavailable.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const showMessage = (message, severity = 'success') => {
    setSnackbar({ open: true, message, severity });
  };

  const handleFileSelection = async (event) => {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';

    if (selected.length === 0) return;

    setSaving(true);

    const addedAt = Date.now();
    const records = selected.map((file, index) => ({
      id: `${addedAt}-${index}-${Math.random().toString(36).slice(2)}`,
      name: file.name,
      size: file.size,
      type: file.type || '',
      addedAt: addedAt + index,
      blob: file,
    }));

    try {
      await saveFiles(records);
      setFiles((current) => [...records, ...current].sort((a, b) => b.addedAt - a.addedAt));
      showMessage(selected.length === 1 ? 'File added' : `${selected.length} files added`);
    } catch (error) {
      showMessage(
        error.message || 'Could not save the selected files. Your browser may be out of storage space.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  const handlePreview = async (file) => {
    if (!isPreviewableTextFile(file)) return;

    setPreviewFile(file);
    setPreviewText('');
    setPreviewError('');
    setPreviewLoading(true);

    try {
      const text = await file.blob.text();
      setPreviewText(text);
    } catch {
      setPreviewError('This file could not be previewed.');
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedFile) return;

    setDeleting(true);
    try {
      await removeSavedFile(selectedFile.id);
      setFiles((current) => current.filter((file) => file.id !== selectedFile.id));
      setSelectedFile(null);
      showMessage('File deleted');
    } catch (error) {
      showMessage(error.message || 'Could not delete this file.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleDownload = (file) => {
    try {
      const url = URL.createObjectURL(file.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      showMessage('Could not download this file.', 'error');
    }
  };

  return (
    <Box sx={{ minHeight: '100vh' }}>
      <AppBar position="static" color="default" elevation={0}>
        <Toolbar>
          <Typography variant="h6" component="div" sx={{ flexGrow: 1 }}>
            File storage
          </Typography>
          <Button
            variant="contained"
            startIcon={saving ? <CircularProgress size={18} color="inherit" /> : <AddIcon />}
            onClick={() => inputRef.current?.click()}
            disabled={saving || loading || Boolean(storageError)}
          >
            Add files
          </Button>
          <input
            ref={inputRef}
            type="file"
            multiple
            hidden
            onChange={handleFileSelection}
            aria-label="Choose files to add"
          />
        </Toolbar>
      </AppBar>

      <Container component="main" maxWidth="md" sx={{ py: 4 }}>
        <Typography variant="h5" component="h1">
          Files
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 3 }}>
          Files are stored in this browser.
        </Typography>

        {storageError ? (
          <Alert severity="error">{storageError}</Alert>
        ) : loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
            <CircularProgress />
          </Box>
        ) : files.length === 0 ? (
          <Typography color="text.secondary">No files yet.</Typography>
        ) : (
          <List disablePadding>
            {files.map((file, index) => (
              <React.Fragment key={file.id}>
                <ListItem
                  disablePadding
                  secondaryAction={
                    <Stack direction="row" spacing={1}>
                      <Tooltip title="Download">
                        <IconButton
                          edge="end"
                          aria-label={`Download ${file.name}`}
                          onClick={() => handleDownload(file)}
                        >
                          <DownloadIcon />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Delete">
                        <IconButton
                          edge="end"
                          aria-label={`Delete ${file.name}`}
                          onClick={() => setSelectedFile(file)}
                        >
                          <DeleteIcon />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  }
                >
                  <ListItemButton
                    onClick={() => handlePreview(file)}
                    disabled={!isPreviewableTextFile(file)}
                    aria-label={isPreviewableTextFile(file) ? `Preview ${file.name}` : undefined}
                  >
                    <ListItemIcon>
                      <InsertDriveFileOutlinedIcon />
                    </ListItemIcon>
                    <ListItemText
                      primary={file.name}
                      secondary={`${fileType(file.name, file.type)} · ${formatBytes(file.size)} · ${formatDate(file.addedAt)}`}
                      slotProps={{
                        primary: { noWrap: true },
                        secondary: { noWrap: true },
                      }}
                    />
                  </ListItemButton>
                </ListItem>
                {index < files.length - 1 && <Divider component="li" />}
              </React.Fragment>
            ))}
          </List>
        )}
      </Container>

      <Dialog
        open={Boolean(selectedFile)}
        onClose={() => !deleting && setSelectedFile(null)}
        aria-labelledby="delete-dialog-title"
      >
        <DialogTitle id="delete-dialog-title">Delete file?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Delete <strong>{selectedFile?.name}</strong>? This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSelectedFile(null)} disabled={deleting}>
            Cancel
          </Button>
          <Button onClick={handleDelete} color="error" disabled={deleting}>
            {deleting ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(previewFile)}
        onClose={() => setPreviewFile(null)}
        fullWidth
        maxWidth="md"
        aria-labelledby="preview-dialog-title"
      >
        <DialogTitle id="preview-dialog-title">{previewFile?.name}</DialogTitle>
        <DialogContent dividers>
          {previewLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress />
            </Box>
          ) : previewError ? (
            <Alert severity="error">{previewError}</Alert>
          ) : (
            <Box
              component="pre"
              sx={{
                m: 0,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
                fontFamily: 'monospace',
                fontSize: 14,
              }}
            >
              {previewText}
            </Box>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewFile(null)}>Close</Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={3000}
        onClose={() => setSnackbar((current) => ({ ...current, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          onClose={() => setSnackbar((current) => ({ ...current, open: false }))}
          severity={snackbar.severity}
          variant="filled"
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}

export default App;
