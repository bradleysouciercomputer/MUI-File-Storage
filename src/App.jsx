import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  AppBar,
  Box,
  Button,
  CircularProgress,
  Container,
  CssBaseline,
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
  MenuItem,
  Snackbar,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Toolbar,
  Tooltip,
  Typography,
  useMediaQuery,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import AccountCircleIcon from '@mui/icons-material/AccountCircle';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import FlagOutlinedIcon from '@mui/icons-material/FlagOutlined';
import AdminPanelSettingsOutlinedIcon from '@mui/icons-material/AdminPanelSettingsOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import ShareOutlinedIcon from '@mui/icons-material/ShareOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import DeleteIcon from '@mui/icons-material/Delete';
import EditIcon from '@mui/icons-material/Edit';
import DownloadIcon from '@mui/icons-material/Download';
import InsertDriveFileOutlinedIcon from '@mui/icons-material/InsertDriveFileOutlined';
import SearchOutlinedIcon from '@mui/icons-material/SearchOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import HistoryOutlinedIcon from '@mui/icons-material/HistoryOutlined';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import {
  downloadCloudFile,
  getSharedCloudFile,
  downloadSharedCloudFile,
  listCloudFileShares,
  createCloudFileShare,
  revokeCloudFileShare,
  submitCloudFileReport,
  checkModerationAccess,
  getMyModerationInfo,
  listModerationReports,
  reviewModerationReport,
  applyModerationAccountAction,
  listModerationBlockedFiles,
  searchModerationUsers,
  unblockModerationFile,
  clearModerationHistory,
  downloadModerationCloudFile,
  deleteCloudFile,
  listCloudFiles,
  renameCloudFile,
  uploadCloudFile,
  supabase,
} from './lib/cloudFiles.js';

const DATABASE_NAME = 'mui-file-storage';
const STORE_NAME = 'files';
const PROFILE_STORAGE_KEY = 'mui-file-storage-profiles';
const ACTIVE_PROFILE_STORAGE_KEY = 'mui-file-storage-active-profile';
const STORAGE_MODE_STORAGE_KEY = 'mui-file-storage-mode';
const THEME_MODE_STORAGE_KEY = 'mui-file-storage-theme-mode';
const DEFAULT_PROFILE = { id: 'default', name: 'My files' };

function loadProfileSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(PROFILE_STORAGE_KEY) || '[]');
    const profiles = Array.isArray(saved)
      ? saved.filter((profile) =>
          profile
          && typeof profile.id === 'string'
          && typeof profile.name === 'string'
          && profile.id.length > 0
          && profile.name.trim().length > 0,
        )
      : [];

    const withDefault = [
      DEFAULT_PROFILE,
      ...profiles.filter((profile) => profile.id !== DEFAULT_PROFILE.id),
    ];
    const savedActiveId = localStorage.getItem(ACTIVE_PROFILE_STORAGE_KEY);
    const activeProfile = withDefault.find((profile) => profile.id === savedActiveId)
      || DEFAULT_PROFILE;

    return { profiles: withDefault, activeProfile };
  } catch {
    return { profiles: [DEFAULT_PROFILE], activeProfile: DEFAULT_PROFILE };
  }
}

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

async function readSavedFiles(profileId) {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).getAll();

    request.onsuccess = () => {
      const records = request.result || [];
      const profileFiles = records.filter(
        (record) => (record.profileId || DEFAULT_PROFILE.id) === profileId,
      );
      profileFiles.sort((a, b) => b.addedAt - a.addedAt);
      resolve(profileFiles);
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

async function removeProfileFiles(profileId) {
  const database = await openDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const request = transaction.objectStore(STORE_NAME).openCursor();

    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;

      if (cursor.value.profileId === profileId) {
        cursor.delete();
      }
      cursor.continue();
    };

    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not delete the account files.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('Account deletion was cancelled.'));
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

function moderationActionLabel(actionType, duration = '') {
  const labels = {
    warning: 'Warning',
    sharing_suspension: `Sharing suspended${duration ? ` (${duration})` : ''}`,
    sharing_ban: 'Permanent sharing ban',
    account_suspension: `Account suspended${duration ? ` (${duration})` : ''}`,
    account_ban: 'Permanent account ban',
    restriction_lifted: 'Restrictions lifted',
  };
  return labels[actionType] || 'Moderation action';
}

function moderationStatusLabel(status) {
  if (!status) return 'No active restrictions';
  const now = Date.now();
  if (status.account_banned_at) return 'Account permanently suspended';
  if (status.account_suspended_until && new Date(status.account_suspended_until).getTime() > now) {
    return `Account suspended until ${formatDate(new Date(status.account_suspended_until).getTime())}`;
  }
  if (status.sharing_banned_at) return 'Sharing permanently disabled';
  if (status.sharing_suspended_until && new Date(status.sharing_suspended_until).getTime() > now) {
    return `Sharing suspended until ${formatDate(new Date(status.sharing_suspended_until).getTime())}`;
  }
  return 'No active restrictions';
}

function moderationHistoryNoticeLabel(entry) {
  if (!entry) return '';
  if (entry.action_type === 'warning') return 'Moderator warning';
  if (entry.action_type === 'restriction_lifted') return 'Your account restrictions were lifted';
  const labels = {
    sharing_suspension: 'Your previous file-sharing suspension',
    account_suspension: 'Your previous account suspension',
    sharing_ban: 'A permanent file-sharing ban was recorded',
    account_ban: 'A permanent account suspension was recorded',
  };
  const label = labels[entry.action_type] || moderationActionLabel(entry.action_type, entry.duration);
  if (entry.ends_at && new Date(entry.ends_at).getTime() <= Date.now()) {
    return `${label} ended`;
  }
  return `Previous moderation action: ${label}`;
}

function suggestedModerationLabel(suggestion) {
  const labels = {
    warning: 'Warning',
    sharing_suspension_24h: '24-hour sharing suspension',
    sharing_suspension_7d: '7-day sharing suspension',
    sharing_suspension_30d: '30-day sharing suspension',
    sharing_ban: 'Permanent sharing ban',
    account_suspension_7d: '7-day account suspension',
    account_ban: 'Permanent account suspension',
  };
  return labels[suggestion] || 'Review account history';
}

function suggestedModerationSelection(suggestion) {
  if (suggestion?.startsWith('sharing_suspension_')) {
    return { action: 'sharing_suspension', duration: suggestion.replace('sharing_suspension_', '') };
  }
  if (suggestion?.startsWith('account_suspension_')) {
    return { action: 'account_suspension', duration: suggestion.replace('account_suspension_', '') };
  }
  return { action: suggestion === 'sharing_ban' || suggestion === 'account_ban' ? suggestion : 'warning', duration: '24h' };
}

function activeModerationRestrictions(status, now = Date.now()) {
  const accountRestricted = Boolean(
    status?.account_banned_at
    || (status?.account_suspended_until && new Date(status.account_suspended_until).getTime() > now),
  );
  const sharingRestricted = Boolean(
    status?.sharing_banned_at
    || (status?.sharing_suspended_until && new Date(status.sharing_suspended_until).getTime() > now),
  );
  return { accountRestricted, sharingRestricted: accountRestricted || sharingRestricted };
}

function moderationEndLabel(status) {
  const now = Date.now();
  if (status?.account_suspended_until && new Date(status.account_suspended_until).getTime() > now) {
    return `until ${formatDate(new Date(status.account_suspended_until).getTime())}`;
  }
  if (status?.sharing_suspended_until && new Date(status.sharing_suspended_until).getTime() > now) {
    return `until ${formatDate(new Date(status.sharing_suspended_until).getTime())}`;
  }
  return 'until a moderator lifts the restriction';
}

function moderationErrorMessage(error, status, file, operation) {
  const rawMessage = error?.message || '';
  const isPolicyDenial = error?.code === '42501'
    || /row.level security|permission denied|not allowed by policy/i.test(rawMessage);

  if (!isPolicyDenial) return rawMessage || `Could not ${operation}.`;

  const restrictions = activeModerationRestrictions(status);
  if (restrictions.accountRestricted) {
    return `Your cloud account is suspended. Your files are being kept safely, but cloud access is unavailable ${moderationEndLabel(status)}. Reason: ${status?.status_reason || 'See your account moderation notice.'}`;
  }
  if (file?.sharingBlocked) {
    return `A moderator has blocked this file from sharing. ${file.sharingBlockReason ? `Reason: ${file.sharingBlockReason}` : 'You cannot create another link for this file.'}`;
  }
  if (restrictions.sharingRestricted) {
    return `Your file-sharing privileges are suspended ${moderationEndLabel(status)}. You can still use your private cloud files. Reason: ${status?.status_reason || 'See your account moderation notice.'}`;
  }
  return `This ${operation} was denied by a server-side access rule. Refresh the app to check for a file or account restriction.`;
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
const IMAGE_FILE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico',
]);
const AUDIO_FILE_EXTENSIONS = new Set([
  'mp3', 'wav', 'ogg', 'oga', 'm4a', 'aac', 'flac', 'opus',
]);
const VIDEO_FILE_EXTENSIONS = new Set([
  'mp4', 'm4v', 'webm', 'ogv', 'mov',
]);

function getFilePreviewType(file) {
  if (!file) return null;

  const mimeType = (file.type || '').toLowerCase();
  const extension = file.name.split('.').pop()?.toLowerCase();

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

  if (
    mimeType.startsWith('text/')
    || textMimeTypes.has(mimeType)
    || TEXT_FILE_EXTENSIONS.has(extension)
  ) {
    return 'text';
  }

  if (mimeType === 'application/pdf' || extension === 'pdf') {
    return 'pdf';
  }

  if (mimeType.startsWith('image/') || IMAGE_FILE_EXTENSIONS.has(extension)) {
    return 'image';
  }

  if (mimeType.startsWith('audio/') || AUDIO_FILE_EXTENSIONS.has(extension)) {
    return 'audio';
  }

  if (mimeType.startsWith('video/') || VIDEO_FILE_EXTENSIONS.has(extension)) {
    return 'video';
  }

  return null;
}

function isPreviewableFile(file) {
  return Boolean(getFilePreviewType(file));
}

function App() {
  const inputRef = useRef(null);
  const previewRequestRef = useRef(0);
  const isMobile = useMediaQuery('(max-width:600px)');
  const [mode, setMode] = useState(() => {
    try {
      return localStorage.getItem(THEME_MODE_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const theme = useMemo(() => createTheme({ palette: { mode } }), [mode]);
  const [storageMode, setStorageMode] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_MODE_STORAGE_KEY) === 'cloud' ? 'cloud' : 'local';
    } catch {
      return 'local';
    }
  });
  const [cloudUser, setCloudUser] = useState(null);
  const [cloudAuthReady, setCloudAuthReady] = useState(false);
  const [cloudDialogOpen, setCloudDialogOpen] = useState(false);
  const [cloudAuthMode, setCloudAuthMode] = useState('signIn');
  const [cloudEmail, setCloudEmail] = useState('');
  const [cloudPassword, setCloudPassword] = useState('');
  const [cloudAuthError, setCloudAuthError] = useState('');
  const [cloudAuthBusy, setCloudAuthBusy] = useState(false);
  const [sharedToken] = useState(() => new URLSearchParams(window.location.search).get('share') || '');
  const [sharedResource, setSharedResource] = useState(null);
  const [sharedResourceLoading, setSharedResourceLoading] = useState(Boolean(
    new URLSearchParams(window.location.search).get('share'),
  ));
  const [sharedResourceError, setSharedResourceError] = useState('');
  const [sharedDownloadLoading, setSharedDownloadLoading] = useState(false);
  const [sharedDownloadError, setSharedDownloadError] = useState('');
  const [fileToShare, setFileToShare] = useState(null);
  const [fileShares, setFileShares] = useState([]);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareCreating, setShareCreating] = useState(false);
  const [revokingShareId, setRevokingShareId] = useState('');
  const [shareError, setShareError] = useState('');
  const [reportDialogOpen, setReportDialogOpen] = useState(false);
  const [reportCategory, setReportCategory] = useState('malware');
  const [reportDetails, setReportDetails] = useState('');
  const [reportError, setReportError] = useState('');
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [isModerator, setIsModerator] = useState(false);
  const [myModerationInfo, setMyModerationInfo] = useState(null);
  const [moderationInfoReady, setModerationInfoReady] = useState(false);
  const [moderationInfoError, setModerationInfoError] = useState('');
  const [moderationDialogOpen, setModerationDialogOpen] = useState(false);
  const [moderationReports, setModerationReports] = useState([]);
  const [moderationBlockedFiles, setModerationBlockedFiles] = useState([]);
  const [moderationUserQuery, setModerationUserQuery] = useState('');
  const [moderationUserResults, setModerationUserResults] = useState([]);
  const [moderationUserSearchBusy, setModerationUserSearchBusy] = useState(false);
  const [moderationUserSearchError, setModerationUserSearchError] = useState('');
  const [moderationLoading, setModerationLoading] = useState(false);
  const [moderationError, setModerationError] = useState('');
  const [moderationActionId, setModerationActionId] = useState('');
  const [moderatingReport, setModeratingReport] = useState(null);
  const [clearHistoryDialogOpen, setClearHistoryDialogOpen] = useState(false);
  const [clearHistoryBusy, setClearHistoryBusy] = useState(false);
  const [accountModerationAction, setAccountModerationAction] = useState('warning');
  const [accountModerationDuration, setAccountModerationDuration] = useState('24h');
  const [accountModerationReason, setAccountModerationReason] = useState('');
  const [accountModerationError, setAccountModerationError] = useState('');
  const [accountModerationBusy, setAccountModerationBusy] = useState(false);
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [profiles, setProfiles] = useState([DEFAULT_PROFILE]);
  const [activeProfile, setActiveProfile] = useState(DEFAULT_PROFILE);
  const [profilesReady, setProfilesReady] = useState(false);
  const [profileDialogOpen, setProfileDialogOpen] = useState(false);
  const [addingProfile, setAddingProfile] = useState(false);
  const [editingProfile, setEditingProfile] = useState(null);
  const [newProfileName, setNewProfileName] = useState('');
  const [profileNameError, setProfileNameError] = useState('');
  const [profileToDelete, setProfileToDelete] = useState(null);
  const [deletingProfile, setDeletingProfile] = useState(false);
  const [saving, setSaving] = useState(false);
  const [storageError, setStorageError] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [fileToRename, setFileToRename] = useState(null);
  const [fileRenameValue, setFileRenameValue] = useState('');
  const [fileRenameError, setFileRenameError] = useState('');
  const [renamingFile, setRenamingFile] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [previewFile, setPreviewFile] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [previewText, setPreviewText] = useState('');
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [snackbar, setSnackbar] = useState({ open: false, message: '', severity: 'success' });

  const restrictions = activeModerationRestrictions(myModerationInfo?.status);
  const accountSuspended = restrictions.accountRestricted;
  const sharingSuspended = restrictions.sharingRestricted;
  const recentModerationWarning = (myModerationInfo?.actions || []).find((entry) => (
    entry.action_type === 'warning'
    && Date.now() - new Date(entry.created_at).getTime() <= 14 * 24 * 60 * 60 * 1000
  ));
  const blockedFileIdsKey = (myModerationInfo?.blockedFiles || [])
    .map((entry) => entry.fileId)
    .sort()
    .join('|');

  const changeStorageMode = (nextMode) => {
    try {
      localStorage.setItem(STORAGE_MODE_STORAGE_KEY, nextMode);
    } catch {
      // The selection still applies for this session.
    }
    setStorageMode(nextMode);
  };

  useEffect(() => {
    const settings = loadProfileSettings();
    setProfiles(settings.profiles);
    setActiveProfile(settings.activeProfile);
    setProfilesReady(true);
  }, []);

  useEffect(() => {
    let mounted = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;
      setCloudUser(session?.user || null);
      if (event === 'SIGNED_OUT' || !session) {
        changeStorageMode('local');
      }
    });

    supabase.auth.getSession()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error) {
          setCloudAuthError(error.message || 'Could not restore your cloud session.');
        }
        const user = data?.session?.user || null;
        setCloudUser(user);
        if (!user && storageMode === 'cloud') {
          changeStorageMode('local');
        }
        setCloudAuthReady(true);
      })
      .catch((error) => {
        if (!mounted) return;
        setCloudAuthError(error.message || 'Could not restore your cloud session.');
        changeStorageMode('local');
        setCloudAuthReady(true);
      });

    return () => {
      mounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!cloudAuthReady) return undefined;

    let active = true;
    if (!cloudUser) {
      setMyModerationInfo(null);
      setModerationInfoError('');
      setModerationInfoReady(true);
      return undefined;
    }

    setModerationInfoReady(false);
    setModerationInfoError('');

    const refresh = async (initial = false) => {
      try {
        const info = await getMyModerationInfo();
        if (!active) return;
        setMyModerationInfo(info);
        setModerationInfoError('');
        setFiles((current) => current.map((file) => {
          const block = info.blockedFiles.find((entry) => entry.fileId === file.id);
          return {
            ...file,
            sharingBlocked: Boolean(block),
            sharingBlockReason: block?.reason || '',
          };
        }));
      } catch (error) {
        if (active) {
          setModerationInfoError(error.message || 'Could not check account moderation notices.');
        }
      } finally {
        if (active && initial) setModerationInfoReady(true);
      }
    };

    refresh(true);
    const refreshOnFocus = () => refresh(false);
    window.addEventListener('focus', refreshOnFocus);
    const intervalId = window.setInterval(() => refresh(false), 15000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', refreshOnFocus);
    };
  }, [cloudAuthReady, cloudUser?.id]);

  useEffect(() => {
    if (!fileToShare || storageMode !== 'cloud' || !myModerationInfo) return;

    const block = myModerationInfo.blockedFiles.find((entry) => entry.fileId === fileToShare.id);
    const restricted = Boolean(block || accountSuspended || sharingSuspended);
    if (!restricted) return;

    setFileShares([]);
    setFileToShare((current) => current ? ({
      ...current,
      sharingBlocked: Boolean(block),
      sharingBlockReason: block?.reason || '',
    }) : current);

    if (block) {
      setShareError(`A moderator blocked this file from sharing. ${block.reason || 'Replacement share links are not allowed.'}`);
    } else {
      setShareError(moderationErrorMessage(
        { code: '42501', message: 'Row-level security policy denied the request.' },
        myModerationInfo.status,
        fileToShare,
        'create a share link',
      ));
    }
  }, [fileToShare?.id, storageMode, blockedFileIdsKey, accountSuspended, sharingSuspended]);

  useEffect(() => {
    if (!cloudAuthReady || !cloudUser) {
      setIsModerator(false);
      return undefined;
    }

    let active = true;
    checkModerationAccess()
      .then((allowed) => {
        if (active) setIsModerator(allowed);
      })
      .catch(() => {
        if (active) setIsModerator(false);
      });

    return () => {
      active = false;
    };
  }, [cloudAuthReady, cloudUser?.id]);

  useEffect(() => {
    if (!sharedToken) return undefined;

    let active = true;
    setSharedResourceLoading(true);
    getSharedCloudFile(sharedToken)
      .then((resource) => {
        if (active) setSharedResource(resource);
      })
      .catch((error) => {
        if (active) setSharedResourceError(error.message || 'This share link is unavailable.');
      })
      .finally(() => {
        if (active) setSharedResourceLoading(false);
      });

    return () => {
      active = false;
    };
  }, [sharedToken]);

  useEffect(() => {
    if (!profilesReady || storageMode !== 'local') return undefined;

    let active = true;
    setFiles([]);
    setLoading(true);
    setStorageError('');

    readSavedFiles(activeProfile.id)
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
  }, [activeProfile.id, profilesReady, storageMode]);

  useEffect(() => {
    if (storageMode !== 'cloud' || !cloudAuthReady || !cloudUser) return undefined;

    let active = true;
    setFiles([]);
    setStorageError('');
    setLoading(true);

    if (!moderationInfoReady) {
      return () => { active = false; };
    }

    if (accountSuspended) {
      setLoading(false);
      return () => { active = false; };
    }

    listCloudFiles()
      .then((cloudFiles) => {
        const blockedFiles = myModerationInfo?.blockedFiles || [];
        if (active) {
          setFiles(cloudFiles.map((file) => {
            const block = blockedFiles.find((entry) => entry.fileId === file.id);
            return {
              ...file,
              sharingBlocked: Boolean(block),
              sharingBlockReason: block?.reason || '',
            };
          }));
        }
      })
      .catch((error) => {
        if (active) {
          const message = moderationErrorMessage(error, myModerationInfo?.status, null, 'load your cloud files');
          setStorageError(message || 'Could not load cloud files.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [storageMode, cloudUser?.id, cloudAuthReady, moderationInfoReady, accountSuspended, blockedFileIdsKey]);

  const handleToggleTheme = () => {
    setMode((currentMode) => {
      const nextMode = currentMode === 'light' ? 'dark' : 'light';
      try {
        localStorage.setItem(THEME_MODE_STORAGE_KEY, nextMode);
      } catch {
        // The current session can still use the selected theme.
      }
      return nextMode;
    });
  };

  const showMessage = (message, severity = 'success') => {
    setSnackbar({ open: true, message, severity });
  };

  const refreshMyModerationInfo = async () => {
    const info = await getMyModerationInfo();
    setMyModerationInfo(info);
    setModerationInfoError('');
    setFiles((current) => current.map((file) => {
      const block = info.blockedFiles.find((entry) => entry.fileId === file.id);
      return {
        ...file,
        sharingBlocked: Boolean(block),
        sharingBlockReason: block?.reason || '',
      };
    }));
    return info;
  };

  const getFriendlyCloudError = async (error, file, operation) => {
    let info = myModerationInfo;
    const policyDenied = error?.code === '42501'
      || /row.level security|permission denied|not allowed by policy/i.test(error?.message || '');
    if (policyDenied && cloudUser) {
      try {
        info = await refreshMyModerationInfo();
      } catch {
        // Keep the last known moderation notice and show a generic policy explanation.
      }
    }
    const currentFile = file && info?.blockedFiles
      ? {
          ...file,
          sharingBlocked: info.blockedFiles.some((entry) => entry.fileId === file.id),
          sharingBlockReason: info.blockedFiles.find((entry) => entry.fileId === file.id)?.reason || '',
        }
      : file;
    return moderationErrorMessage(error, info?.status, currentFile, operation);
  };

  const handleStorageModeChange = (nextMode) => {
    if (!nextMode) return;
    if (nextMode === 'cloud' && !cloudUser) {
      setCloudAuthMode('signIn');
      setCloudAuthError('');
      setCloudDialogOpen(true);
      return;
    }
    changeStorageMode(nextMode);
  };

  const buildShareUrl = (token) => {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('share', token);
    return url.toString();
  };

  const openShareDialog = async (file) => {
    if (!file.isCloud) {
      showMessage('Switch to Cloud and import this file before sharing it.', 'info');
      return;
    }

    setFileToShare(file);
    setFileShares([]);
    setShareError('');
    setShareLoading(true);
    try {
      const info = await refreshMyModerationInfo();
      const block = info.blockedFiles.find((entry) => entry.fileId === file.id);
      const currentFile = {
        ...file,
        sharingBlocked: Boolean(block),
        sharingBlockReason: block?.reason || '',
      };
      setFileToShare(currentFile);
      if (block) {
        setShareError(`A moderator blocked this file from sharing. ${block.reason ? `Reason: ${block.reason}` : ''}`);
        return;
      }

      const currentRestrictions = activeModerationRestrictions(info.status);
      if (currentRestrictions.accountRestricted || currentRestrictions.sharingRestricted) {
        setShareError(moderationErrorMessage(
          { code: '42501', message: 'Row-level security policy denied the request.' },
          info.status,
          currentFile,
          'create a share link',
        ));
        return;
      }

      setFileShares(await listCloudFileShares(file.id));
    } catch (error) {
      setShareError(error.message || 'Could not check sharing permissions.');
    } finally {
      setShareLoading(false);
    }
  };

  const handleCreateShare = async () => {
    if (!fileToShare || !cloudUser || !fileToShare.isCloud || fileToShare.sharingBlocked) return;

    setShareCreating(true);
    setShareError('');
    try {
      const info = await refreshMyModerationInfo();
      const block = info.blockedFiles.find((entry) => entry.fileId === fileToShare.id);
      if (block) {
        const blockedFile = { ...fileToShare, sharingBlocked: true, sharingBlockReason: block.reason || '' };
        setFileToShare(blockedFile);
        setShareError(`A moderator blocked this file from sharing. ${block.reason ? `Reason: ${block.reason}` : ''}`);
        return;
      }
      const currentRestrictions = activeModerationRestrictions(info.status);
      if (currentRestrictions.accountRestricted || currentRestrictions.sharingRestricted) {
        setShareError(moderationErrorMessage(
          { code: '42501', message: 'Row-level security policy denied the request.' },
          info.status,
          fileToShare,
          'create a share link',
        ));
        return;
      }

      const share = await createCloudFileShare(fileToShare.id, cloudUser.id);
      setFileShares((current) => [share, ...current]);
      showMessage('Share link created');
    } catch (error) {
      setShareError(moderationErrorMessage(error, myModerationInfo?.status, fileToShare, 'create a share link'));
    } finally {
      setShareCreating(false);
    }
  };

  const handleCopyShare = async (token) => {
    try {
      await navigator.clipboard.writeText(buildShareUrl(token));
      showMessage('Share link copied');
    } catch {
      setShareError('Could not copy automatically. Select the link and copy it manually.');
    }
  };

  const handleRevokeShare = async (shareId) => {
    setRevokingShareId(shareId);
    setShareError('');
    try {
      await revokeCloudFileShare(shareId);
      setFileShares((current) => current.filter((share) => share.id !== shareId));
      showMessage('Share link revoked');
    } catch (error) {
      setShareError(error.message || 'Could not revoke this share link.');
    } finally {
      setRevokingShareId('');
    }
  };

  const handleSubmitSharedReport = async () => {
    setReportSubmitting(true);
    setReportError('');
    try {
      await submitCloudFileReport(sharedToken, reportCategory, reportDetails);
      setReportSubmitted(true);
      setReportDialogOpen(false);
      setReportDetails('');
    } catch (error) {
      setReportError(error.message || 'Could not submit this report.');
    } finally {
      setReportSubmitting(false);
    }
  };

  const handleOpenModeration = async () => {
    setModerationDialogOpen(true);
    setModerationLoading(true);
    setModerationError('');
    try {
      const [reports, blockedFiles] = await Promise.all([
        listModerationReports(),
        listModerationBlockedFiles(),
      ]);
      setModerationReports(reports);
      setModerationBlockedFiles(blockedFiles);
    } catch (error) {
      setModerationError(error.message || 'Could not load moderation data.');
    } finally {
      setModerationLoading(false);
    }
  };

  const handleSearchModerationUsers = async () => {
    const query = moderationUserQuery.trim();
    if (query.length < 3) {
      setModerationUserSearchError('Enter at least 3 characters of an email address or user ID.');
      setModerationUserResults([]);
      return;
    }

    setModerationUserSearchBusy(true);
    setModerationUserSearchError('');
    try {
      const users = await searchModerationUsers(query);
      setModerationUserResults(users);
      if (!users.length) setModerationUserSearchError('No matching accounts found.');
    } catch (error) {
      setModerationUserSearchError(error.message || 'Could not search accounts.');
    } finally {
      setModerationUserSearchBusy(false);
    }
  };

  const handleUnblockModerationFile = async (block) => {
    setModerationActionId(`unblock:${block.file_id}`);
    setModerationError('');
    try {
      await unblockModerationFile(block.file_id);
      setModerationBlockedFiles((current) => current.filter((item) => item.file_id !== block.file_id));
      setFiles((current) => current.map((file) => (
        file.id === block.file_id
          ? { ...file, sharingBlocked: false, sharingBlockReason: '' }
          : file
      )));
      if (cloudUser?.id === block.owner_id) {
        try {
          await refreshMyModerationInfo();
        } catch {
          // The next scheduled refresh will update the owner's local notice.
        }
      }
      showMessage(`Sharing unblocked for ${block.file_name}. The owner can create a new link.`);
    } catch (error) {
      setModerationError(error.message || 'Could not unblock this file.');
    } finally {
      setModerationActionId('');
    }
  };

  const handleReviewReport = async (report, decision) => {
    setModerationActionId(report.id);
    setModerationError('');
    try {
      await reviewModerationReport(report.id, decision);
      const nextStatus = decision === 'block' ? 'actioned' : 'dismissed';
      setModerationReports((current) => current.map((item) => (
        item.id === report.id
          ? { ...item, status: nextStatus, reviewed_at: new Date().toISOString() }
          : item
      )));
      if (decision === 'block') {
        const blockedAt = new Date().toISOString();
        setFiles((current) => current.map((file) => (
          file.id === report.file_id
            ? { ...file, sharingBlocked: true, sharingBlockReason: 'Blocked after a user report' }
            : file
        )));
        setModerationBlockedFiles((current) => [
          ...current.filter((block) => block.file_id !== report.file_id),
          {
            file_id: report.file_id,
            owner_id: report.owner_id,
            owner_email: report.owner_email || 'Unknown account',
            file_name: report.file_name,
            reason: 'Blocked after a user report',
            blocked_at: blockedAt,
          },
        ]);
        showMessage('File blocked from sharing. Existing share links have been revoked; a new link can only be created after a moderator unblocks it.');
      } else {
        showMessage('Report dismissed');
      }
    } catch (error) {
      setModerationError(error.message || 'Could not apply this moderation action.');
    } finally {
      setModerationActionId('');
    }
  };

  const handleOpenAccountModeration = (account, directAccount = false) => {
    const suggestion = suggestedModerationSelection(account.recommended_action);
    setModeratingReport({
      ...account,
      report_id: directAccount ? null : (account.report_id || account.id || null),
    });
    setAccountModerationAction(suggestion.action);
    setAccountModerationDuration(suggestion.duration);
    setAccountModerationReason('');
    setAccountModerationError('');
  };

  const handleApplyAccountModeration = async () => {
    if (!moderatingReport) return;
    if (!accountModerationReason.trim()) {
      setAccountModerationError('Enter a reason for this moderation action.');
      return;
    }

    setAccountModerationBusy(true);
    setAccountModerationError('');
    try {
      const result = await applyModerationAccountAction({
        userId: moderatingReport.owner_id,
        actionType: accountModerationAction,
        duration: ['sharing_suspension', 'account_suspension'].includes(accountModerationAction)
          ? accountModerationDuration
          : '',
        reason: accountModerationReason.trim(),
        reportId: moderatingReport.report_id || null,
      });
      // The action is already committed by the server. Close the form before
      // refreshing so a temporary refresh error cannot make the moderator
      // accidentally submit the same sanction a second time.
      setModeratingReport(null);
      let refreshMessage = '';
      try {
        const [reports, blockedFiles] = await Promise.all([
          listModerationReports(),
          listModerationBlockedFiles(),
        ]);
        setModerationReports(reports);
        setModerationBlockedFiles(blockedFiles);
        if (moderationUserQuery.trim().length >= 3) {
          setModerationUserResults(await searchModerationUsers(moderationUserQuery.trim()));
        }
      } catch {
        refreshMessage = ' The moderation lists could not refresh; use Refresh to reload them.';
      }

      if (accountModerationAction === 'warning') {
        showMessage(`Warning recorded in the account history.${refreshMessage}`);
      } else if (accountModerationAction === 'restriction_lifted') {
        showMessage(`Account restrictions lifted.${refreshMessage}`);
      } else {
        const count = Number(result?.revokedShareCount) || 0;
        showMessage(`${moderationActionLabel(accountModerationAction, accountModerationDuration)} applied. ${count} existing share link(s) revoked.${refreshMessage}`);
      }
    } catch (error) {
      setAccountModerationError(error.message || 'Could not apply this account action.');
    } finally {
      setAccountModerationBusy(false);
    }
  };

  const handleClearModerationHistory = async () => {
    if (!moderatingReport?.owner_id) return;
    setClearHistoryBusy(true);
    try {
      const result = await clearModerationHistory(moderatingReport.owner_id);
      const deletedCount = Number(result?.deletedActionCount) || 0;
      setModeratingReport((current) => current ? ({
        ...current,
        moderation_history: [],
        confirmed_violations: 0,
        recommended_action: 'warning',
      }) : current);
      setModerationReports((current) => current.map((report) => (
        report.owner_id === moderatingReport.owner_id
          ? { ...report, moderation_history: [], confirmed_violations: 0, recommended_action: 'warning' }
          : report
      )));
      setModerationUserResults((current) => current.map((account) => (
        account.owner_id === moderatingReport.owner_id
          ? { ...account, moderation_history: [], confirmed_violations: 0, recommended_action: 'warning' }
          : account
      )));
      setClearHistoryDialogOpen(false);
      showMessage(`${deletedCount} moderation history entr${deletedCount === 1 ? 'y' : 'ies'} cleared. Any active restrictions were left unchanged.`, 'info');
    } catch (error) {
      setAccountModerationError(error.message || 'Could not clear moderation history.');
      setClearHistoryDialogOpen(false);
    } finally {
      setClearHistoryBusy(false);
    }
  };

  const handleCloudAuth = async () => {
    const email = cloudEmail.trim();
    if (!email || !cloudPassword) {
      setCloudAuthError('Enter your email and password.');
      return;
    }

    setCloudAuthBusy(true);
    setCloudAuthError('');
    try {
      if (cloudAuthMode === 'signUp') {
        const { data, error } = await supabase.auth.signUp({
          email,
          password: cloudPassword,
          options: {
            emailRedirectTo: `${window.location.origin}${window.location.pathname}`,
          },
        });
        if (error) throw error;

        if (!data.session) {
          setCloudPassword('');
          setCloudAuthMode('signIn');
          showMessage('Check your email for a confirmation link, then sign in.', 'info');
          return;
        }

        setCloudUser(data.user);
      } else {
        const { data, error } = await supabase.auth.signInWithPassword({
          email,
          password: cloudPassword,
        });
        if (error) throw error;
        setCloudUser(data.user);
      }

      setCloudPassword('');
      setCloudDialogOpen(false);
      changeStorageMode('cloud');
      showMessage('Cloud storage connected');
    } catch (error) {
      setCloudAuthError(error.message || 'Could not connect to your cloud account.');
    } finally {
      setCloudAuthBusy(false);
    }
  };

  const handleCloudSignOut = async () => {
    setCloudAuthBusy(true);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setCloudUser(null);
      changeStorageMode('local');
      setCloudDialogOpen(false);
      showMessage('Signed out of cloud storage');
    } catch (error) {
      setCloudAuthError(error.message || 'Could not sign out.');
    } finally {
      setCloudAuthBusy(false);
    }
  };

  const handleSwitchProfile = (profile) => {
    try {
      localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profile.id);
    } catch {
      showMessage('Could not save the active profile in this browser.', 'error');
      return;
    }

    setActiveProfile(profile);
    setProfileDialogOpen(false);
    setAddingProfile(false);
    setEditingProfile(null);
  };

  const handleCreateProfile = () => {
    const name = newProfileName.trim();

    if (!name) {
      setProfileNameError('Enter a name for this account.');
      return;
    }

    if (profiles.some((profile) => profile.name.toLowerCase() === name.toLowerCase())) {
      setProfileNameError('An account with this name already exists.');
      return;
    }

    const profile = {
      id: window.crypto?.randomUUID?.()
        || `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      name,
    };
    const nextProfiles = [...profiles, profile];

    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(nextProfiles));
      localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profile.id);
    } catch {
      showMessage('Could not save this account in browser storage.', 'error');
      return;
    }

    setProfiles(nextProfiles);
    setActiveProfile(profile);
    setNewProfileName('');
    setProfileNameError('');
    setAddingProfile(false);
    setEditingProfile(null);
    setProfileDialogOpen(false);
    showMessage(`Switched to ${profile.name}`);
  };

  const handleRenameProfile = () => {
    if (!editingProfile) return;

    const name = newProfileName.trim();
    if (!name) {
      setProfileNameError('Enter a name for this account.');
      return;
    }

    if (profiles.some(
      (profile) => profile.id !== editingProfile.id
        && profile.name.toLowerCase() === name.toLowerCase(),
    )) {
      setProfileNameError('An account with this name already exists.');
      return;
    }

    const nextProfiles = profiles.map((profile) => (
      profile.id === editingProfile.id ? { ...profile, name } : profile
    ));
    const renamedProfile = nextProfiles.find((profile) => profile.id === editingProfile.id);

    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(nextProfiles));
    } catch {
      showMessage('Could not save the account name in this browser.', 'error');
      return;
    }

    setProfiles(nextProfiles);
    if (activeProfile.id === editingProfile.id) {
      setActiveProfile(renamedProfile);
    }
    setEditingProfile(null);
    setNewProfileName('');
    setProfileNameError('');
    showMessage('Account renamed');
  };

  const handleDeleteProfile = async () => {
    if (!profileToDelete || profileToDelete.id === DEFAULT_PROFILE.id) return;

    const profile = profileToDelete;
    const nextProfiles = profiles.filter((item) => item.id !== profile.id);
    const isActiveProfile = activeProfile.id === profile.id;

    setDeletingProfile(true);
    try {
      localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(nextProfiles));
      if (isActiveProfile) {
        localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, DEFAULT_PROFILE.id);
      }

      await removeProfileFiles(profile.id);

      setProfiles(nextProfiles);
      if (isActiveProfile) {
        setActiveProfile(DEFAULT_PROFILE);
      }
      setProfileToDelete(null);
      setEditingProfile(null);
      setAddingProfile(false);
      showMessage(`${profile.name} deleted`);
    } catch (error) {
      try {
        localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(profiles));
        if (isActiveProfile) {
          localStorage.setItem(ACTIVE_PROFILE_STORAGE_KEY, profile.id);
        }
      } catch {
        // Keep the original error message; browser storage may be unavailable.
      }
      showMessage(error.message || 'Could not delete this account.', 'error');
    } finally {
      setDeletingProfile(false);
    }
  };

  const handleCloudUploads = async (items) => {
    if (!cloudUser || items.length === 0) return;

    try {
      const info = await refreshMyModerationInfo();
      if (activeModerationRestrictions(info.status).accountRestricted) {
        showMessage(moderationErrorMessage(
          { code: '42501', message: 'Row-level security policy denied the request.' },
          info.status,
          null,
          'upload files',
        ), 'error');
        return;
      }
    } catch (error) {
      showMessage(error.message || 'Could not check your account restrictions. Please try again.', 'error');
      return;
    }

    setSaving(true);
    const uploaded = [];
    const failures = [];

    for (const item of items) {
      try {
        uploaded.push(await uploadCloudFile(item, cloudUser.id));
      } catch (error) {
        failures.push(`${item.name || 'File'}: ${await getFriendlyCloudError(error, null, 'upload this file') || 'Upload failed'}`);
      }
    }

    if (uploaded.length > 0) {
      setFiles((current) => [...uploaded, ...current].sort((a, b) => b.addedAt - a.addedAt));
    }

    if (failures.length > 0) {
      const summary = `${uploaded.length} uploaded, ${failures.length} failed. ${failures[0]}`;
      showMessage(summary, 'error');
    } else {
      showMessage(uploaded.length === 1 ? 'File uploaded' : `${uploaded.length} files uploaded`);
    }
    setSaving(false);
  };

  const handleImportLocalFiles = async () => {
    try {
      const localFiles = await readSavedFiles(activeProfile.id);
      if (localFiles.length === 0) {
        showMessage(`No files in the local profile “${activeProfile.name}”.`, 'info');
        return;
      }
      await handleCloudUploads(localFiles);
    } catch (error) {
      showMessage(error.message || 'Could not read local files for import.', 'error');
    }
  };

  const handleFileSelection = async (event) => {
    const selected = Array.from(event.target.files || []);
    event.target.value = '';

    if (selected.length === 0) return;

    if (storageMode === 'cloud') {
      await handleCloudUploads(selected);
      return;
    }

    setSaving(true);

    const addedAt = Date.now();
    const records = selected.map((file, index) => ({
      id: `${addedAt}-${index}-${Math.random().toString(36).slice(2)}`,
      name: file.name,
      size: file.size,
      type: file.type || '',
      addedAt: addedAt + index,
      profileId: activeProfile.id,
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

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    return () => {
      previewRequestRef.current += 1;
    };
  }, []);

  const handlePreview = async (file) => {
    const previewType = getFilePreviewType(file);
    if (!previewType) return;

    const requestId = ++previewRequestRef.current;
    setPreviewFile(file);
    setPreviewText('');
    setPreviewError('');
    setPreviewUrl('');
    setPreviewLoading(true);

    try {
      const blob = file.isModerationPreview
        ? await downloadModerationCloudFile(file.id)
        : file.isCloud ? await downloadCloudFile(file) : file.blob;
      if (requestId !== previewRequestRef.current) return;

      if (previewType === 'text') {
        const content = await blob.text();
        if (requestId !== previewRequestRef.current) return;
        setPreviewText(content);
      } else {
        setPreviewUrl(URL.createObjectURL(blob));
      }
    } catch (error) {
      if (requestId !== previewRequestRef.current) return;
      const message = file.isModerationPreview
        ? (error.message || 'This reported file could not be previewed.')
        : file.isCloud
          ? await getFriendlyCloudError(error, file, 'preview this file')
          : (error.message || 'This file could not be previewed.');
      if (requestId === previewRequestRef.current) setPreviewError(message);
    } finally {
      if (requestId === previewRequestRef.current) setPreviewLoading(false);
    }
  };

  const handleModerationFileReview = async (report) => {
    const file = {
      id: report.file_id,
      name: report.file_name,
      size: Number(report.file_size) || 0,
      type: report.mime_type || '',
      isCloud: true,
      isModerationPreview: true,
    };

    if (isPreviewableFile(file)) {
      await handlePreview(file);
      return;
    }

    try {
      const blob = await downloadModerationCloudFile(report.file_id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = report.file_name || 'reported-file';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      showMessage(error.message || 'Could not retrieve the reported file.', 'error');
    }
  };

  const closePreview = () => {
    previewRequestRef.current += 1;
    setPreviewFile(null);
    setPreviewText('');
    setPreviewError('');
    setPreviewUrl('');
    setPreviewLoading(false);
  };

  const openRenameDialog = (file) => {
    setFileToRename(file);
    setFileRenameValue(file.name);
    setFileRenameError('');
  };

  const handleRenameFile = async () => {
    if (!fileToRename) return;

    const name = fileRenameValue.trim();
    if (!name) {
      setFileRenameError('Enter a file name.');
      return;
    }
    if (
      name.includes('/') ||
      name.includes('\\') ||
      [...name].some((character) => character.charCodeAt(0) < 32)
    ) {
      setFileRenameError('File names cannot contain slashes or control characters.');
      return;
    }

    if (name === fileToRename.name) {
      setFileToRename(null);
      return;
    }

    setRenamingFile(true);
    try {
      let renamedFile;
      if (fileToRename.isCloud) {
        renamedFile = await renameCloudFile(fileToRename, name);
      } else {
        renamedFile = { ...fileToRename, name };
        await saveFiles([renamedFile]);
      }
      setFiles((current) => current.map((file) => (
        file.id === renamedFile.id ? renamedFile : file
      )));
      setFileToRename(null);
      showMessage('File renamed');
    } catch (error) {
      const message = fileToRename.isCloud
        ? await getFriendlyCloudError(error, fileToRename, 'rename this file')
        : (error.message || 'Could not rename this file.');
      showMessage(message, 'error');
    } finally {
      setRenamingFile(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedFile) return;

    setDeleting(true);
    try {
      if (selectedFile.isCloud) {
        await deleteCloudFile(selectedFile);
      } else {
        await removeSavedFile(selectedFile.id);
      }
      setFiles((current) => current.filter((file) => file.id !== selectedFile.id));
      setSelectedFile(null);
      showMessage('File deleted');
    } catch (error) {
      const message = selectedFile.isCloud
        ? await getFriendlyCloudError(error, selectedFile, 'delete this file')
        : (error.message || 'Could not delete this file.');
      showMessage(message, 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleSharedDownload = async () => {
    if (!sharedToken || !sharedResource || sharedDownloadLoading) return;
    setSharedDownloadLoading(true);
    setSharedDownloadError('');
    try {
      const blob = await downloadSharedCloudFile(sharedToken);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = sharedResource.file.name || 'download';
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setSharedDownloadError(error.message || 'Could not download this shared file.');
    } finally {
      setSharedDownloadLoading(false);
    }
  };

  const handleDownload = async (file) => {
    try {
      const blob = file.isCloud ? await downloadCloudFile(file) : file.blob;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = file.name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      const message = file.isCloud
        ? await getFriendlyCloudError(error, file, 'download this file')
        : (error.message || 'Could not download this file.');
      showMessage(message, 'error');
    }
  };

  if (sharedToken) {
    return (
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <Box sx={{ minHeight: '100vh' }}>
          <AppBar position="static" color="default" elevation={0}>
            <Toolbar>
              <Typography variant="h6" component="div">File storage</Typography>
            </Toolbar>
          </AppBar>
          <Container component="main" maxWidth="sm" sx={{ py: { xs: 3, sm: 5 }, px: { xs: 2, sm: 3 } }}>
            {sharedResourceLoading ? (
              <Box sx={{ display: 'flex', justifyContent: 'center', py: 6 }}>
                <CircularProgress />
              </Box>
            ) : sharedResourceError ? (
              <Alert severity="error">{sharedResourceError}</Alert>
            ) : sharedResource ? (
              <Stack spacing={2}>
                <Typography variant="h5" component="h1">Shared file</Typography>
                <Box>
                  <Typography variant="h6" component="div" sx={{ overflowWrap: 'anywhere' }}>
                    {sharedResource.file.name}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {fileType(sharedResource.file.name, sharedResource.file.mimeType)}
                    {' · '}
                    {formatBytes(sharedResource.file.size)}
                  </Typography>
                </Box>
                <Button
                  variant="contained"
                  startIcon={sharedDownloadLoading ? <CircularProgress size={18} color="inherit" /> : <DownloadIcon />}
                  onClick={handleSharedDownload}
                  disabled={sharedDownloadLoading}
                  sx={{ alignSelf: 'flex-start' }}
                >
                  {sharedDownloadLoading ? 'Preparing download…' : 'Download file'}
                </Button>
                {sharedDownloadError && <Alert severity="error">{sharedDownloadError}</Alert>}
                <Typography variant="body2" color="text.secondary">
                  This link provides access to this file only. The owner can revoke access at any time.
                </Typography>
                {reportSubmitted ? (
                  <Alert severity="success">Thanks. Your report has been submitted for moderator review.</Alert>
                ) : (
                  <Button
                    color="error"
                    variant="text"
                    startIcon={<FlagOutlinedIcon />}
                    onClick={() => {
                      setReportCategory('malware');
                      setReportDetails('');
                      setReportError('');
                      setReportDialogOpen(true);
                    }}
                    sx={{ alignSelf: 'flex-start' }}
                  >
                    Report this file
                  </Button>
                )}
              </Stack>
            ) : (
              <Alert severity="error">This share link is unavailable.</Alert>
            )}
          </Container>
          <Dialog
            open={reportDialogOpen}
            onClose={() => !reportSubmitting && setReportDialogOpen(false)}
            aria-labelledby="report-shared-file-title"
            fullWidth
            maxWidth="sm"
          >
            <DialogTitle id="report-shared-file-title">Report shared file</DialogTitle>
            <DialogContent>
              <DialogContentText>
                Reports are private. Choose the reason that best describes the issue and include any useful context.
              </DialogContentText>
              <Stack spacing={2} sx={{ mt: 2 }}>
                <TextField
                  select
                  fullWidth
                  label="Reason"
                  value={reportCategory}
                  onChange={(event) => setReportCategory(event.target.value)}
                >
                  <MenuItem value="malware">Malware or harmful download</MenuItem>
                  <MenuItem value="illegal">Illegal content</MenuItem>
                  <MenuItem value="harassment">Harassment or threats</MenuItem>
                  <MenuItem value="privacy">Personal or private information</MenuItem>
                  <MenuItem value="sexual">Sexual or exploitative content</MenuItem>
                  <MenuItem value="spam">Spam or deceptive content</MenuItem>
                  <MenuItem value="other">Other concern</MenuItem>
                </TextField>
                <TextField
                  fullWidth
                  multiline
                  minRows={3}
                  maxRows={6}
                  label="Additional details (optional)"
                  value={reportDetails}
                  onChange={(event) => setReportDetails(event.target.value.slice(0, 1200))}
                  helperText={`${reportDetails.length}/1,200 characters`}
                />
                {reportError && <Alert severity="error">{reportError}</Alert>}
              </Stack>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setReportDialogOpen(false)} disabled={reportSubmitting}>Cancel</Button>
              <Button
                color="error"
                variant="contained"
                onClick={handleSubmitSharedReport}
                disabled={reportSubmitting}
              >
                {reportSubmitting ? 'Submitting…' : 'Submit report'}
              </Button>
            </DialogActions>
          </Dialog>
        </Box>
      </ThemeProvider>
    );
  }

  return (
    <ThemeProvider theme={theme}>
      <CssBaseline />
      <Box sx={{ minHeight: '100vh' }}>
      <AppBar position="static" color="default" elevation={0}>
        <Toolbar
          sx={{
            px: { xs: 1.5, sm: 2 },
            gap: { xs: 0.5, sm: 1 },
            minHeight: { xs: 56, sm: 64 },
          }}
        >
          <Typography
            variant="h6"
            component="div"
            noWrap
            sx={{ flexGrow: 1, minWidth: 0, fontSize: { xs: '1.1rem', sm: '1.25rem' } }}
          >
            File storage
          </Typography>
          {storageMode === 'local' ? (
          <Button
            color="inherit"
            size={isMobile ? 'small' : 'medium'}
            startIcon={<AccountCircleIcon />}
            onClick={() => {
              setAddingProfile(false);
              setProfileNameError('');
              setProfileDialogOpen(true);
            }}
            aria-label={`Switch account, current account: ${activeProfile.name}`}
            sx={{
              mr: { xs: 0, sm: 1 },
              minWidth: 0,
              maxWidth: { xs: 112, sm: 200 },
              px: { xs: 0.75, sm: 1.5 },
              '& .MuiButton-startIcon': { mr: { xs: 0.5, sm: 1 } },
            }}
          >
            <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {activeProfile.name}
            </Box>
          </Button>
          ) : (
            <Button
              color="inherit"
              size={isMobile ? 'small' : 'medium'}
              startIcon={<AccountCircleIcon />}
              onClick={() => setCloudDialogOpen(true)}
              aria-label={`Cloud account: ${cloudUser?.email || ''}`}
              sx={{
                mr: { xs: 0, sm: 1 },
                minWidth: 0,
                maxWidth: { xs: 112, sm: 200 },
                px: { xs: 0.75, sm: 1.5 },
                '& .MuiButton-startIcon': { mr: { xs: 0.5, sm: 1 } },
              }}
            >
              <Box component="span" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {cloudUser?.email || 'Cloud account'}
              </Box>
            </Button>
          )}
          {isModerator && (
            <Tooltip title="Moderation tools">
              <IconButton
                color="inherit"
                size={isMobile ? 'small' : 'medium'}
                onClick={handleOpenModeration}
                aria-label="Open moderation tools"
              >
                <AdminPanelSettingsOutlinedIcon />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title={mode === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}>
            <IconButton
              color="inherit"
              size={isMobile ? 'small' : 'medium'}
              onClick={handleToggleTheme}
              aria-label={mode === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              sx={{ flexShrink: 0, mr: { xs: 0, sm: 1 } }}
            >
              {mode === 'light' ? <DarkModeOutlinedIcon /> : <LightModeOutlinedIcon />}
            </IconButton>
          </Tooltip>
          <Button
            variant="contained"
            size={isMobile ? 'small' : 'medium'}
            startIcon={saving ? <CircularProgress size={18} color="inherit" /> : <AddIcon />}
            onClick={() => inputRef.current?.click()}
            disabled={saving || loading || Boolean(storageError) || (storageMode === 'cloud' && accountSuspended)}
            sx={{ flexShrink: 0, px: { xs: 1.25, sm: 2 } }}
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

      <Container component="main" maxWidth="md" sx={{ py: { xs: 2.5, sm: 4 }, px: { xs: 2, sm: 3 } }}>
        <Typography variant="h5" component="h1">
          Files
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, mb: 2 }}>
          {storageMode === 'cloud'
            ? `Stored in your cloud account · ${files.length} files · ${formatBytes(files.reduce((total, file) => total + file.size, 0))} used.`
            : 'Files are stored in this browser.'}
        </Typography>

        {cloudUser && moderationInfoError && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            We could not refresh your moderation notices. Server-side restrictions still apply; refresh the page to retry.
          </Alert>
        )}
        {cloudUser && accountSuspended && (
          <Alert severity="error" sx={{ mb: 2 }}>
            <strong>{myModerationInfo?.status?.account_banned_at ? 'Your cloud account is permanently suspended.' : 'Your cloud account is suspended.'}</strong>
            {' '}Your files are being kept safely, but cloud file access is unavailable {moderationEndLabel(myModerationInfo?.status)}. You can still sign in to read this notice. Reason: {myModerationInfo?.status?.status_reason || 'No reason was provided.'}
          </Alert>
        )}
        {cloudUser && !accountSuspended && sharingSuspended && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            <strong>{myModerationInfo?.status?.sharing_banned_at ? 'File sharing is permanently disabled for your account.' : 'Your file-sharing privileges are suspended.'}</strong>
            {' '}You can still upload, download, rename, and delete your private cloud files, but you cannot create share links {moderationEndLabel(myModerationInfo?.status)}. Existing share links have been revoked. Reason: {myModerationInfo?.status?.status_reason || 'No reason was provided.'}
          </Alert>
        )}
        {cloudUser && !accountSuspended && !sharingSuspended && recentModerationWarning && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            <strong>A moderator warning was recorded for this account.</strong>
            {' '}{recentModerationWarning.reason}
            {' '}(Recorded {formatDate(new Date(recentModerationWarning.created_at).getTime())}. This notice clears after 14 days.)
          </Alert>
        )}

        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          alignItems={{ xs: 'stretch', sm: 'center' }}
          sx={{ mb: 3 }}
        >
          <ToggleButtonGroup
            exclusive
            size="small"
            value={storageMode}
            onChange={(_event, nextMode) => handleStorageModeChange(nextMode)}
            aria-label="Storage location"
          >
            <ToggleButton value="local">Local</ToggleButton>
            <ToggleButton value="cloud">Cloud</ToggleButton>
          </ToggleButtonGroup>
          {storageMode === 'cloud' && (
            <Tooltip title={`Upload files from the local profile “${activeProfile.name}”`}>
              <span>
                <Button
                  size="small"
                  startIcon={<CloudUploadOutlinedIcon />}
                  onClick={handleImportLocalFiles}
                  disabled={saving || loading || accountSuspended}
                >
                  Import local files
                </Button>
              </span>
            </Tooltip>
          )}
        </Stack>

        {accountSuspended && storageMode === 'cloud' ? (
          <Alert severity="info">
            Your cloud files are temporarily unavailable while this account suspension is active. No files have been deleted.
          </Alert>
        ) : storageError ? (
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
                <ListItem disablePadding sx={{ display: 'block' }}>
                  <Box
                    sx={{
                      display: 'flex',
                      flexDirection: { xs: 'column', sm: 'row' },
                      alignItems: { xs: 'stretch', sm: 'center' },
                      gap: { xs: 0.25, sm: 1 },
                      px: { xs: 0.5, sm: 0 },
                      py: { xs: 0.75, sm: 0.25 },
                    }}
                  >
                    <ListItemButton
                      onClick={() => handlePreview(file)}
                      disabled={!isPreviewableFile(file)}
                      aria-label={isPreviewableFile(file) ? `Preview ${file.name}` : undefined}
                      sx={{ flex: { xs: '0 0 auto', sm: '1 1 auto' }, width: { xs: '100%', sm: 'auto' }, minWidth: 0, px: { xs: 1, sm: 2 } }}
                    >
                      <ListItemIcon sx={{ minWidth: { xs: 40, sm: 56 } }}>
                        <InsertDriveFileOutlinedIcon />
                      </ListItemIcon>
                      <ListItemText
                        sx={{ minWidth: 0 }}
                        primary={file.name}
                        secondary={`${fileType(file.name, file.type)} · ${formatBytes(file.size)} · ${formatDate(file.addedAt)}${file.sharingBlocked ? ` · Sharing blocked by a moderator${file.sharingBlockReason ? ` — ${file.sharingBlockReason}` : ''}` : ''}`}
                        slotProps={{
                          primary: { noWrap: true },
                          secondary: { sx: { overflowWrap: 'anywhere' } },
                        }}
                      />
                    </ListItemButton>
                    <Stack
                      direction="row"
                      spacing={0.5}
                      justifyContent="flex-end"
                      sx={{
                        flexShrink: 0,
                        alignSelf: { xs: 'flex-end', sm: 'center' },
                        pr: { xs: 1, sm: 2 },
                        pl: { xs: 1, sm: 0 },
                      }}
                    >
                      <Tooltip title="Rename">
                        <IconButton
                          aria-label={`Rename ${file.name}`}
                          onClick={() => openRenameDialog(file)}
                        >
                          <EditIcon />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={file.sharingBlocked
                        ? `Sharing disabled by moderators${file.sharingBlockReason ? `: ${file.sharingBlockReason}` : ''}`
                        : sharingSuspended ? 'Your account is currently restricted from sharing'
                          : file.isCloud ? 'Share' : 'Import to Cloud to share'}>
                        <span>
                          <IconButton
                            aria-label={file.isCloud ? `Share ${file.name}` : `Import ${file.name} to Cloud to share`}
                            onClick={() => openShareDialog(file)}
                            disabled={!file.isCloud || file.sharingBlocked || sharingSuspended || accountSuspended}
                          >
                            <ShareOutlinedIcon />
                          </IconButton>
                        </span>
                      </Tooltip>
                      <Tooltip title="Download">
                        <IconButton
                          aria-label={`Download ${file.name}`}
                          onClick={() => handleDownload(file)}
                        >
                          <DownloadIcon />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title="Delete">
                        <IconButton
                          aria-label={`Delete ${file.name}`}
                          onClick={() => setSelectedFile(file)}
                        >
                          <DeleteIcon />
                        </IconButton>
                      </Tooltip>
                    </Stack>
                  </Box>
                </ListItem>
                {index < files.length - 1 && <Divider component="li" />}
              </React.Fragment>
            ))}
          </List>
        )}
      </Container>

      <Dialog
        open={Boolean(fileToShare)}
        onClose={() => !shareCreating && setFileToShare(null)}
        aria-labelledby="share-file-dialog-title"
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle id="share-file-dialog-title">Share file</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Anyone with a share link can download this file. Links stay active until you revoke them.
          </DialogContentText>
          {fileToShare?.sharingBlocked && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              A moderator has blocked this file from sharing. {fileToShare.sharingBlockReason || 'The owner cannot create replacement share links for this file.'}
            </Alert>
          )}
          {!fileToShare?.sharingBlocked && sharingSuspended && (
            <Alert severity="warning" sx={{ mt: 2 }}>
              Your account is currently restricted from sharing {moderationEndLabel(myModerationInfo?.status)}. Reason: {myModerationInfo?.status?.status_reason || 'No reason was provided.'}
            </Alert>
          )}
          {shareError && <Alert severity="error" sx={{ mt: 2 }}>{shareError}</Alert>}
          {shareLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={24} />
            </Box>
          ) : fileShares.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2 }}>
              No active share links for this file.
            </Typography>
          ) : (
            <Stack spacing={2} sx={{ mt: 2 }}>
              {fileShares.map((share) => (
                <Box key={share.id}>
                  <TextField
                    fullWidth
                    size="small"
                    label="Share link"
                    value={buildShareUrl(share.token)}
                    InputProps={{ readOnly: true }}
                  />
                  <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 0.5 }}>
                    <Button
                      size="small"
                      startIcon={<ContentCopyIcon />}
                      onClick={() => handleCopyShare(share.token)}
                    >
                      Copy link
                    </Button>
                    <Button
                      size="small"
                      color="error"
                      startIcon={<DeleteIcon />}
                      onClick={() => handleRevokeShare(share.id)}
                      disabled={Boolean(revokingShareId)}
                    >
                      {revokingShareId === share.id ? 'Revoking…' : 'Revoke'}
                    </Button>
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFileToShare(null)} disabled={shareCreating}>
            Close
          </Button>
          <Button
            variant="contained"
            onClick={handleCreateShare}
            disabled={shareLoading || shareCreating || !fileToShare?.isCloud || fileToShare?.sharingBlocked || sharingSuspended || accountSuspended}
          >
            {shareCreating ? 'Creating…' : 'Create link'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={moderationDialogOpen}
        onClose={() => !moderationActionId && setModerationDialogOpen(false)}
        aria-labelledby="moderation-dialog-title"
        fullWidth
        maxWidth="md"
        fullScreen={isMobile}
      >
        <DialogTitle id="moderation-dialog-title">Moderation tools</DialogTitle>
        <DialogContent dividers>
          <DialogContentText>
            Review reported files, remove sharing blocks, and apply account actions directly. Blocking a file revokes its active share links but never deletes the owner's original file.
          </DialogContentText>
          {moderationError && <Alert severity="error" sx={{ mt: 2 }}>{moderationError}</Alert>}

          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle1">Find an account</Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1 }}>
            <TextField
              fullWidth
              size="small"
              label="Email address or user ID"
              value={moderationUserQuery}
              onChange={(event) => {
                setModerationUserQuery(event.target.value);
                setModerationUserSearchError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') handleSearchModerationUsers();
              }}
              helperText="Search by a partial email address or the beginning of a user ID."
            />
            <Button
              variant="outlined"
              startIcon={moderationUserSearchBusy ? <CircularProgress size={16} /> : <SearchOutlinedIcon />}
              onClick={handleSearchModerationUsers}
              disabled={moderationUserSearchBusy || moderationUserQuery.trim().length < 3}
              sx={{ minWidth: { sm: 130 } }}
            >
              {moderationUserSearchBusy ? 'Searching…' : 'Search'}
            </Button>
          </Stack>
          {moderationUserSearchError && (
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {moderationUserSearchError}
            </Typography>
          )}
          {moderationUserResults.length > 0 && (
            <Stack spacing={1} sx={{ mt: 1 }}>
              {moderationUserResults.map((account) => (
                <Box key={account.owner_id} sx={{ display: 'flex', alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between', gap: 1, py: 1, borderBottom: 1, borderColor: 'divider' }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ overflowWrap: 'anywhere', fontWeight: 500 }}>
                      {account.owner_email}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere', display: 'block' }}>
                      {account.owner_id}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {account.confirmed_violations || 0} confirmed violation(s) · {moderationStatusLabel(account.account_status)}
                    </Typography>
                  </Box>
                  <Button size="small" onClick={() => handleOpenAccountModeration(account, true)} disabled={Boolean(moderationActionId)}>
                    Moderate
                  </Button>
                </Box>
              ))}
            </Stack>
          )}

          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle1">Blocked files</Typography>
          {moderationLoading ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>Loading blocks…</Typography>
          ) : moderationBlockedFiles.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 1 }}>
              No files are currently blocked from sharing.
            </Typography>
          ) : (
            <Stack spacing={1} sx={{ mt: 1 }}>
              {moderationBlockedFiles.map((block) => (
                <Box key={block.file_id} sx={{ display: 'flex', alignItems: { xs: 'flex-start', sm: 'center' }, justifyContent: 'space-between', gap: 1, py: 1, borderBottom: 1, borderColor: 'divider' }}>
                  <Box sx={{ minWidth: 0 }}>
                    <Typography variant="body2" sx={{ fontWeight: 500, overflowWrap: 'anywhere' }}>{block.file_name}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere' }}>
                      {block.owner_email} · Blocked {formatDate(new Date(block.blocked_at).getTime())}
                    </Typography>
                    {block.reason && <Typography variant="caption" color="text.secondary">{block.reason}</Typography>}
                  </Box>
                  <Button
                    size="small"
                    startIcon={<LockOpenOutlinedIcon />}
                    onClick={() => handleUnblockModerationFile(block)}
                    disabled={Boolean(moderationActionId)}
                  >
                    {moderationActionId === `unblock:${block.file_id}` ? 'Unblocking…' : 'Unblock'}
                  </Button>
                </Box>
              ))}
            </Stack>
          )}

          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle1">User reports</Typography>
          {moderationLoading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
              <CircularProgress />
            </Box>
          ) : moderationReports.length === 0 ? (
            <Typography color="text.secondary" sx={{ py: 3 }}>
              No reports have been submitted.
            </Typography>
          ) : (
            <Stack spacing={2} sx={{ mt: 2 }}>
              {moderationReports.map((report) => (
                <Box key={report.id} sx={{ pb: 2, borderBottom: 1, borderColor: 'divider' }}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={0.75} justifyContent="space-between">
                    <Typography variant="subtitle1" sx={{ overflowWrap: 'anywhere', fontWeight: 500 }}>
                      {report.file_name}
                    </Typography>
                    <Typography
                      variant="caption"
                      color={report.status === 'pending' ? 'warning.main' : 'text.secondary'}
                      sx={{ textTransform: 'capitalize' }}
                    >
                      {report.status === 'actioned' ? 'Action taken' : report.status}
                    </Typography>
                  </Stack>
                  <Typography variant="body2" color="text.secondary">
                    {({
                      malware: 'Malware or harmful download',
                      illegal: 'Illegal content',
                      harassment: 'Harassment or threats',
                      privacy: 'Personal or private information',
                      sexual: 'Sexual or exploitative content',
                      spam: 'Spam or deceptive content',
                      other: 'Other concern',
                    })[report.category] || 'Other concern'}
                    {' · '}
                    {fileType(report.file_name, report.mime_type)}
                    {' · '}
                    {formatBytes(Number(report.file_size) || 0)}
                    {' · '}
                    Reported {formatDate(new Date(report.created_at).getTime())}
                  </Typography>
                  {report.details && (
                    <Typography variant="body2" sx={{ mt: 1, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {report.details}
                    </Typography>
                  )}
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1, overflowWrap: 'anywhere' }}>
                    Owner: {report.owner_email || 'Unknown account'} · {report.owner_id}
                  </Typography>
                  <Typography variant="body2" sx={{ mt: 0.75 }}>
                    Confirmed violations: {report.confirmed_violations || 0}
                    {' · '}
                    Suggested next step: {suggestedModerationLabel(report.recommended_action)}
                  </Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                    Current account status: {moderationStatusLabel(report.account_status)}
                  </Typography>
                  <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
                    <Button
                      size="small"
                      startIcon={<VisibilityOutlinedIcon />}
                      onClick={() => handleModerationFileReview(report)}
                      disabled={!report.file_id || Boolean(moderationActionId)}
                    >
                      {isPreviewableFile({ name: report.file_name, type: report.mime_type }) ? 'Preview file' : 'Download for review'}
                    </Button>
                  </Stack>
                  {report.status === 'pending' && (
                    <Stack direction={{ xs: 'column-reverse', sm: 'row' }} spacing={1} justifyContent="flex-end" sx={{ mt: 1.5 }}>
                      <Button
                        size="small"
                        onClick={() => handleReviewReport(report, 'dismiss')}
                        disabled={Boolean(moderationActionId)}
                      >
                        {moderationActionId === report.id ? 'Saving…' : 'Dismiss report'}
                      </Button>
                      <Button
                        size="small"
                        variant="contained"
                        color="error"
                        startIcon={<BlockOutlinedIcon />}
                        onClick={() => handleReviewReport(report, 'block')}
                        disabled={Boolean(moderationActionId)}
                      >
                        {moderationActionId === report.id ? 'Applying…' : 'Block file from sharing'}
                      </Button>
                    </Stack>
                  )}
                  <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1 }}>
                    <Button
                      size="small"
                      onClick={() => handleOpenAccountModeration(report)}
                      disabled={Boolean(moderationActionId)}
                    >
                      Moderate account
                    </Button>
                  </Stack>
                </Box>
              ))}
            </Stack>
          )}
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 2 }}>
            Existing signed download URLs may remain usable until their one-hour expiration, even after the share links are removed.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setModerationDialogOpen(false)} disabled={Boolean(moderationActionId)}>Close</Button>
          <Button
            onClick={handleOpenModeration}
            disabled={moderationLoading || Boolean(moderationActionId)}
          >
            Refresh
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(moderatingReport)}
        onClose={() => !accountModerationBusy && setModeratingReport(null)}
        aria-labelledby="account-moderation-dialog-title"
        fullWidth
        maxWidth="sm"
        fullScreen={isMobile}
      >
        <DialogTitle id="account-moderation-dialog-title">Moderate account</DialogTitle>
        <DialogContent dividers>
          <Typography variant="body2" color="text.secondary">
            {moderatingReport?.owner_email || 'Unknown account'}
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', overflowWrap: 'anywhere', mt: 0.5 }}>
            {moderatingReport?.owner_id}
          </Typography>
          <Typography variant="body2" sx={{ mt: 1 }}>
            Confirmed violations: {moderatingReport?.confirmed_violations || 0}
            {' · '}
            Suggested next step: {suggestedModerationLabel(moderatingReport?.recommended_action)}
          </Typography>
          <Alert severity={moderationStatusLabel(moderatingReport?.account_status) === 'No active restrictions' ? 'info' : 'warning'} sx={{ mt: 1.5 }}>
            {moderationStatusLabel(moderatingReport?.account_status)}
          </Alert>
          <Typography variant="subtitle2" sx={{ mt: 2, mb: 1 }}>
            Moderation history
          </Typography>
          {moderatingReport?.moderation_history?.length ? (
            <Stack spacing={1} sx={{ mb: 2 }}>
              {moderatingReport.moderation_history.slice(0, 12).map((entry) => (
                <Box key={entry.id} sx={{ pb: 1, borderBottom: 1, borderColor: 'divider' }}>
                  <Typography variant="body2" sx={{ fontWeight: 500 }}>
                    {moderationActionLabel(entry.action_type, entry.duration)}
                    {' · '}
                    {formatDate(new Date(entry.created_at).getTime())}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {entry.reason}
                  </Typography>
                  {entry.ends_at && (
                    <Typography variant="caption" color="text.secondary">
                      Ends {formatDate(new Date(entry.ends_at).getTime())}
                    </Typography>
                  )}
                </Box>
              ))}
            </Stack>
          ) : (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              No previous moderation actions.
            </Typography>
          )}
          <Divider sx={{ my: 2 }} />
          <Typography variant="subtitle2" sx={{ mb: 1 }}>
            New action
          </Typography>
          <TextField
            select
            fullWidth
            size="small"
            label="Action"
            value={accountModerationAction}
            onChange={(event) => setAccountModerationAction(event.target.value)}
            disabled={accountModerationBusy}
            sx={{ mb: 2 }}
          >
            <MenuItem value="warning">Issue warning</MenuItem>
            <MenuItem value="sharing_suspension">Suspend file sharing</MenuItem>
            <MenuItem value="sharing_ban">Permanently ban file sharing</MenuItem>
            <MenuItem value="account_suspension">Suspend account</MenuItem>
            <MenuItem value="account_ban">Permanently suspend account</MenuItem>
            <MenuItem value="restriction_lifted">Lift all restrictions</MenuItem>
          </TextField>
          {['sharing_suspension', 'account_suspension'].includes(accountModerationAction) && (
            <TextField
              select
              fullWidth
              size="small"
              label="Duration"
              value={accountModerationDuration}
              onChange={(event) => setAccountModerationDuration(event.target.value)}
              disabled={accountModerationBusy}
              sx={{ mb: 2 }}
            >
              <MenuItem value="24h">24 hours</MenuItem>
              <MenuItem value="7d">7 days</MenuItem>
              <MenuItem value="30d">30 days</MenuItem>
            </TextField>
          )}
          <TextField
            fullWidth
            multiline
            minRows={2}
            maxRows={5}
            label="Reason"
            value={accountModerationReason}
            onChange={(event) => setAccountModerationReason(event.target.value)}
            disabled={accountModerationBusy}
            helperText="This reason is saved in the account's moderation history."
          />
          {accountModerationError && <Alert severity="error" sx={{ mt: 2 }}>{accountModerationError}</Alert>}
          <Alert severity="info" sx={{ mt: 2 }}>
            Reports alone do not count as violations. Only a warning or sanction you record here adds to the account's confirmed violation history. Suspensions revoke existing share links; account suspensions restrict cloud access while still allowing the user to sign in and read notices.
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button
            color="error"
            startIcon={<HistoryOutlinedIcon />}
            onClick={() => setClearHistoryDialogOpen(true)}
            disabled={accountModerationBusy || clearHistoryBusy}
          >
            Clear history
          </Button>
          <Button onClick={() => setModeratingReport(null)} disabled={accountModerationBusy}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color={accountModerationAction.includes('ban') || accountModerationAction === 'account_suspension' ? 'error' : 'primary'}
            onClick={handleApplyAccountModeration}
            disabled={accountModerationBusy || !accountModerationReason.trim()}
          >
            {accountModerationBusy ? 'Applying…' : 'Apply action'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={clearHistoryDialogOpen}
        onClose={() => !clearHistoryBusy && setClearHistoryDialogOpen(false)}
        aria-labelledby="clear-moderation-history-title"
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle id="clear-moderation-history-title">Clear moderation history?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            This permanently removes the recorded moderation actions for {moderatingReport?.owner_email || 'this account'}. Any currently active account or sharing restrictions will remain in place.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setClearHistoryDialogOpen(false)} disabled={clearHistoryBusy}>Cancel</Button>
          <Button
            color="error"
            variant="contained"
            onClick={handleClearModerationHistory}
            disabled={clearHistoryBusy}
          >
            {clearHistoryBusy ? 'Clearing…' : 'Clear history'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={cloudDialogOpen}
        onClose={() => !cloudAuthBusy && setCloudDialogOpen(false)}
        aria-labelledby="cloud-dialog-title"
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id="cloud-dialog-title">
          {cloudUser ? 'Cloud account' : cloudAuthMode === 'signUp' ? 'Create cloud account' : 'Sign in to cloud storage'}
        </DialogTitle>
        <DialogContent>
          {cloudUser ? (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <Typography>{cloudUser.email}</Typography>
              <Typography variant="body2" color="text.secondary">
                Your files are stored in your private cloud account and are available when you sign in on another device.
              </Typography>
              {accountSuspended && (
                <Alert severity="error">
                  Cloud access is suspended {moderationEndLabel(myModerationInfo?.status)}. Your files have not been deleted. Reason: {myModerationInfo?.status?.status_reason || 'No reason was provided.'}
                </Alert>
              )}
              {!accountSuspended && sharingSuspended && (
                <Alert severity="warning">
                  File sharing is disabled {moderationEndLabel(myModerationInfo?.status)}. Your private cloud files remain available. Reason: {myModerationInfo?.status?.status_reason || 'No reason was provided.'}
                </Alert>
              )}
              <Divider />
              <Typography variant="subtitle2">Moderation history</Typography>
              {myModerationInfo?.actions?.length ? (
                <Stack spacing={1}>
                  {myModerationInfo.actions.slice(0, 10).map((entry) => (
                    <Box key={entry.id} sx={{ pb: 1, borderBottom: 1, borderColor: 'divider' }}>
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>
                        {moderationActionLabel(entry.action_type, entry.duration)}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {formatDate(new Date(entry.created_at).getTime())}
                      </Typography>
                      <Typography variant="body2" sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                        {entry.reason}
                      </Typography>
                    </Box>
                  ))}
                </Stack>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  No moderation actions have been recorded for this account.
                </Typography>
              )}
            </Stack>
          ) : (
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField
                autoFocus
                fullWidth
                label="Email"
                type="email"
                value={cloudEmail}
                onChange={(event) => {
                  setCloudEmail(event.target.value);
                  setCloudAuthError('');
                }}
                autoComplete="email"
              />
              <TextField
                fullWidth
                label="Password"
                type="password"
                value={cloudPassword}
                onChange={(event) => {
                  setCloudPassword(event.target.value);
                  setCloudAuthError('');
                }}
                autoComplete={cloudAuthMode === 'signUp' ? 'new-password' : 'current-password'}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') handleCloudAuth();
                }}
              />
              {cloudAuthError && <Alert severity="error">{cloudAuthError}</Alert>}
              <Typography variant="body2" color="text.secondary">
                Cloud files are private to your account. The local storage option remains available without signing in.
              </Typography>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          {cloudUser ? (
            <>
              <Button color="error" onClick={handleCloudSignOut} disabled={cloudAuthBusy}>
                {cloudAuthBusy ? 'Signing out…' : 'Sign out'}
              </Button>
              <Button onClick={() => setCloudDialogOpen(false)} disabled={cloudAuthBusy}>
                Close
              </Button>
            </>
          ) : (
            <>
              <Button
                onClick={() => {
                  setCloudAuthMode((current) => current === 'signIn' ? 'signUp' : 'signIn');
                  setCloudAuthError('');
                }}
                disabled={cloudAuthBusy}
              >
                {cloudAuthMode === 'signUp' ? 'Have an account? Sign in' : 'Create account'}
              </Button>
              <Button
                variant="contained"
                onClick={handleCloudAuth}
                disabled={cloudAuthBusy || !cloudEmail.trim() || !cloudPassword}
              >
                {cloudAuthBusy
                  ? 'Please wait…'
                  : cloudAuthMode === 'signUp' ? 'Create account' : 'Sign in'}
              </Button>
            </>
          )}
        </DialogActions>
      </Dialog>

      <Dialog
        open={profileDialogOpen}
        onClose={() => {
          setProfileDialogOpen(false);
          setAddingProfile(false);
          setEditingProfile(null);
          setProfileNameError('');
        }}
        aria-labelledby="profile-dialog-title"
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id="profile-dialog-title">
          {addingProfile ? 'Add account' : editingProfile ? 'Rename account' : 'Switch account'}
        </DialogTitle>
        <DialogContent>
          {addingProfile || editingProfile ? (
            <TextField
              autoFocus
              fullWidth
              margin="dense"
              label="Name"
              placeholder="Enter a name"
              value={newProfileName}
              onChange={(event) => {
                setNewProfileName(event.target.value);
                setProfileNameError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  if (editingProfile) handleRenameProfile();
                  else handleCreateProfile();
                }
              }}
              error={Boolean(profileNameError)}
              helperText={profileNameError || (editingProfile
                ? 'Choose a new name for this profile.'
                : 'This name identifies the local profile.')}
              inputProps={{ maxLength: 40 }}
            />
          ) : (
            <>
              <List disablePadding>
                {profiles.map((profile) => (
                  <ListItem key={profile.id} disablePadding sx={{ display: 'flex', minWidth: 0 }}>
                    <ListItemButton
                      selected={profile.id === activeProfile.id}
                      onClick={() => handleSwitchProfile(profile)}
                      sx={{ flex: 1, minWidth: 0 }}
                    >
                      <ListItemText
                        sx={{ minWidth: 0 }}
                        primary={profile.name}
                        secondary={profile.id === activeProfile.id ? 'Current account' : undefined}
                        slotProps={{ primary: { noWrap: true } }}
                      />
                    </ListItemButton>
                    {profile.id !== DEFAULT_PROFILE.id && (
                      <Stack direction="row" spacing={0} sx={{ flexShrink: 0, pr: 1 }}>
                        <Tooltip title="Rename account">
                          <IconButton
                            size="small"
                            aria-label={`Rename ${profile.name}`}
                            onClick={() => {
                              setAddingProfile(false);
                              setEditingProfile(profile);
                              setNewProfileName(profile.name);
                              setProfileNameError('');
                            }}
                          >
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                        <Tooltip title="Delete account">
                          <IconButton
                            size="small"
                            color="error"
                            aria-label={`Delete ${profile.name}`}
                            onClick={() => setProfileToDelete(profile)}
                          >
                            <DeleteIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      </Stack>
                    )}
                  </ListItem>
                ))}
              </List>
              <Alert severity="info" sx={{ mt: 2 }}>
                These profiles keep file lists separate on this browser, but they are not password-protected.
                Anyone using this browser can switch between them.
              </Alert>
            </>
          )}
        </DialogContent>
        <DialogActions>
          {addingProfile || editingProfile ? (
            <>
              <Button onClick={() => {
                setAddingProfile(false);
                setEditingProfile(null);
                setNewProfileName('');
                setProfileNameError('');
              }}>
                Back
              </Button>
              <Button
                onClick={editingProfile ? handleRenameProfile : handleCreateProfile}
                variant="contained"
              >
                {editingProfile ? 'Save changes' : 'Add account'}
              </Button>
            </>
          ) : (
            <>
              <Button
                startIcon={<AddIcon />}
                onClick={() => {
                  setNewProfileName('');
                  setProfileNameError('');
                  setEditingProfile(null);
                  setAddingProfile(true);
                }}
              >
                Add account
              </Button>
              <Button onClick={() => setProfileDialogOpen(false)}>Close</Button>
            </>
          )}
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(profileToDelete)}
        onClose={() => !deletingProfile && setProfileToDelete(null)}
        aria-labelledby="delete-profile-dialog-title"
      >
        <DialogTitle id="delete-profile-dialog-title">Delete account?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Delete <strong>{profileToDelete?.name}</strong> and all files stored in this account?
            This cannot be undone.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setProfileToDelete(null)} disabled={deletingProfile}>
            Cancel
          </Button>
          <Button
            onClick={handleDeleteProfile}
            color="error"
            disabled={deletingProfile}
          >
            {deletingProfile ? 'Deleting…' : 'Delete account'}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog
        open={Boolean(fileToRename)}
        onClose={() => !renamingFile && setFileToRename(null)}
        aria-labelledby="rename-file-dialog-title"
        fullWidth
        maxWidth="xs"
      >
        <DialogTitle id="rename-file-dialog-title">Rename file</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            margin="dense"
            label="File name"
            value={fileRenameValue}
            onChange={(event) => {
              setFileRenameValue(event.target.value);
              setFileRenameError('');
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') handleRenameFile();
            }}
            error={Boolean(fileRenameError)}
            helperText={fileRenameError || 'The file extension is part of the name.'}
            disabled={renamingFile}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setFileToRename(null)} disabled={renamingFile}>
            Cancel
          </Button>
          <Button onClick={handleRenameFile} variant="contained" disabled={renamingFile}>
            {renamingFile ? 'Saving…' : 'Save'}
          </Button>
        </DialogActions>
      </Dialog>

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
        onClose={closePreview}
        fullScreen={isMobile}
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
          ) : getFilePreviewType(previewFile) === 'image' ? (
            <Box
              component="img"
              src={previewUrl}
              alt={previewFile?.name || 'Image preview'}
              sx={{
                display: 'block',
                maxWidth: '100%',
                maxHeight: { xs: 'calc(100vh - 150px)', sm: '70vh' },
                mx: 'auto',
                objectFit: 'contain',
              }}
            />
          ) : getFilePreviewType(previewFile) === 'pdf' ? (
            <Box
              component="iframe"
              src={previewUrl}
              title="PDF preview"
              sx={{
                display: 'block',
                width: '100%',
                height: { xs: 'calc(100vh - 150px)', sm: '70vh' },
                border: 0,
              }}
            />
          ) : getFilePreviewType(previewFile) === 'audio' ? (
            <Box sx={{ py: 2 }}>
              <Box
                component="audio"
                src={previewUrl}
                controls
                sx={{ display: 'block', width: '100%' }}
              />
            </Box>
          ) : getFilePreviewType(previewFile) === 'video' ? (
            <Box
              component="video"
              src={previewUrl}
              controls
              playsInline
              sx={{
                display: 'block',
                width: '100%',
                maxHeight: { xs: 'calc(100vh - 150px)', sm: '70vh' },
                mx: 'auto',
                bgcolor: 'black',
              }}
            />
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
          <Button onClick={closePreview}>Close</Button>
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
    </ThemeProvider>
  );
}

export default App;
