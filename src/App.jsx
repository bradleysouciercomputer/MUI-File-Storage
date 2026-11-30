import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Paper,
  Snackbar,
  Stack,
  Toolbar,
  Tooltip,
  Typography,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CloudOffOutlinedIcon from '@mui/icons-material/CloudOffOutlined';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import StorageRoundedIcon from '@mui/icons-material/StorageRounded';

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

function App() {
  const inputRef = useRef(null);
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'success' });

  const totalSize = useMemo(
    () => files.reduce((total, file) => total + (file.size || 0), 0),
    [files],
  );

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
      showMessage(selected.length === 1 ? 'File added successfully' : `${selected.length} files added successfully`);
    } catch (error) {
      showMessage(
        error.message || 'Could not save the selected files. Your browser may be out of storage space.',
        'error',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedFile) return;

    try {
      await removeSavedFile(selectedFile.id);
      setFiles((current) => current.filter((file) => file.id !== selectedFile.id));
      showMessage('File deleted');
      setSelectedFile(null);
    } catch (error) {
      showMessage(error.message || 'Could not delete this file.', 'error');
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

  const openFilePicker = () => inputRef.current?.click();

  return (
    <Box className="app-shell">
      <AppBar position="static" color="inherit" elevation={0} className="top-bar">
        <Toolbar className="top-toolbar">
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box className="brand-icon">
              <StorageRoundedIcon />
            </Box>
            <Typography variant="h6" component="div" fontWeight={700}>
              MUI File Storage
            </Typography>
          </Stack>
          <Typography variant="body2" color="text.secondary" className="top-caption">
            Private to this browser
          </Typography>
        </Toolbar>
      </AppBar>

      <Container maxWidth="md" className="main-content">
        <Box className="page-heading">
          <Box>
            <Typography variant="h4" component="h1" fontWeight={700} letterSpacing="-0.7px">
              Your files
            </Typography>
            <Typography color="text.secondary" sx={{ mt: 0.75 }}>
              A simple place to keep files on this device.
            </Typography>
          </Box>
          <Button
            variant="contained"
            size="large"
            startIcon={saving ? <CircularProgress size={18} color="inherit" /> : <AddRoundedIcon />}
            onClick={openFilePicker}
            disabled={saving || loading || Boolean(storageError)}
            className="add-button"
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
        </Box>

        <Paper variant="outlined" className="summary-card">
          <Stack direction="row" spacing={1.5} alignItems="center">
            <Box className="summary-icon">
              <FolderOpenOutlinedIcon />
            </Box>
            <Box>
              <Typography variant="body2" color="text.secondary">Files stored</Typography>
              <Typography variant="h6" fontWeight={700} lineHeight={1.35}>
                {files.length} {files.length === 1 ? 'file' : 'files'}
              </Typography>
            </Box>
          </Stack>
          <Divider orientation="vertical" flexItem />
          <Box>
            <Typography variant="body2" color="text.secondary">Total size</Typography>
            <Typography variant="h6" fontWeight={700} lineHeight={1.35}>
              {formatBytes(totalSize)}
            </Typography>
          </Box>
        </Paper>

        {storageError ? (
          <Alert severity="error" icon={<CloudOffOutlinedIcon />} sx={{ mt: 3 }}>
            {storageError} Try opening this site in a browser window where local site data is allowed.
          </Alert>
        ) : (
          <Box sx={{ mt: 4 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
              <Typography variant="h6" fontWeight={700}>All files</Typography>
              <Typography variant="body2" color="text.secondary">
                {files.length} {files.length === 1 ? 'item' : 'items'}
              </Typography>
            </Stack>

            {loading ? (
              <Paper variant="outlined" className="empty-card">
                <CircularProgress size={28} />
              </Paper>
            ) : files.length === 0 ? (
              <Paper variant="outlined" className="empty-card">
                <Box className="empty-icon">
                  <FolderOpenOutlinedIcon />
                </Box>
                <Typography variant="h6" fontWeight={700}>No files yet</Typography>
                <Typography color="text.secondary" sx={{ mt: 0.75, maxWidth: 360 }}>
                  Add a file from your device and it will appear here.
                </Typography>
                <Button
                  variant="outlined"
                  startIcon={<AddRoundedIcon />}
                  onClick={openFilePicker}
                  disabled={saving}
                  sx={{ mt: 2.5 }}
                >
                  Choose files
                </Button>
              </Paper>
            ) : (
              <Paper variant="outlined" className="file-list">
                {files.map((file, index) => (
                  <React.Fragment key={file.id}>
                    <Box className="file-row">
                      <Box className="file-icon">
                        <InsertDriveFileOutlinedIcon />
                      </Box>
                      <Box className="file-details">
                        <Tooltip title={file.name} placement="top-start">
                          <Typography variant="body1" fontWeight={500} noWrap>
                            {file.name}
                          </Typography>
                        </Tooltip>
                        <Typography variant="body2" color="text.secondary" noWrap>
                          {fileType(file.name, file.type)} <span className="metadata-dot">·</span> {formatBytes(file.size)} <span className="metadata-dot">·</span> {formatDate(file.addedAt)}
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <Tooltip title="Download">
                          <IconButton
                            aria-label={`Download ${file.name}`}
                            onClick={() => handleDownload(file)}
                            color="primary"
                          >
                            <DownloadRoundedIcon />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete">
                          <IconButton
                            aria-label={`Delete ${file.name}`}
                            onClick={() => setSelectedFile(file)}
                            color="default"
                          >
                            <DeleteOutlineRoundedIcon />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    </Box>
                    {index < files.length - 1 && <Divider />}
                  </React.Fragment>
                ))}
              </Paper>
            )}
          </Box>
        )}

        <Typography variant="body2" color="text.secondary" className="storage-note">
          <StorageRoundedIcon fontSize="small" />
          Files stay in this browser on this device. They are not uploaded to a server.
        </Typography>
      </Container>

      <Dialog
        open={Boolean(selectedFile)}
        onClose={() => setSelectedFile(null)}
        aria-labelledby="delete-dialog-title"
      >
        <DialogTitle id="delete-dialog-title">Delete file?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Are you sure you want to delete <strong>{selectedFile?.name}</strong>? This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setSelectedFile(null)} color="inherit">Cancel</Button>
          <Button onClick={handleDelete} color="error" variant="contained">Delete</Button>
        </DialogActions>
      </Dialog>

      <Snackbar
        open={snackbar.open}
        autoHideDuration={3500}
        onClose={() => setSnackbar((current) => ({ ...current, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          onClose={() => setSnackbar((current) => ({ ...current, open: false }))}
          severity={snackbar.severity}
          variant="filled"
          sx={{ width: '100%' }}
        >
          {snackbar.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}

export default App;
