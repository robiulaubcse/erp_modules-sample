import React, { useState, useEffect, useRef } from 'react';
import { 
  onAuthStateChanged, 
  User as FirebaseUser
} from 'firebase/auth';
import { 
  collection, 
  doc, 
  getDoc, 
  setDoc, 
  onSnapshot,
  query,
  orderBy,
  where,
  getDocs,
  deleteDoc,
  updateDoc,
  writeBatch
} from 'firebase/firestore';
import { 
  auth, 
  db, 
  OperationType, 
  handleFirestoreError,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInAnonymously,
  signOut,
  updatePassword,
  reauthenticateWithCredential,
  EmailAuthProvider
} from './lib/firebase';
import { User, Role, Order, Roll, CutPlan, MASTER_ACCOUNTS_MAP, MASTER_CREDENTIALS, ROLE_PRESETS, detectUserRolePreset } from './types';
import { 
  LayoutDashboard, 
  Package, 
  Scissors, 
  ShoppingCart, 
  LogOut, 
  User as UserIcon,
  ChevronRight,
  ChevronDown,
  Plus,
  ArrowLeft,
  Shield,
  Menu,
  MoveRight,
  Tags,
  Activity,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Eye,
  EyeOff,
  CheckCircle2,
  X,
  MessageSquare,
  TrendingUp,
  WifiOff,
  RefreshCw
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

// Modules
import MerchandiserModule from './components/MerchandiserModule';
import StoreModule from './components/StoreModule';
import FabricIssueModule from './components/FabricIssueModule';
import PlannerModule from './components/PlannerModule';
import CuttingModule from './components/CuttingModule';
import AdminModule from './components/AdminModule';
import TrimModule from './components/TrimModule';
import SewingModule from './components/SewingModule';
import SewingIcon from './components/SewingIcon';
import WashModule from './components/WashModule';
import WashIcon from './components/WashIcon';
import FinishingModule from './components/FinishingModule';
import FinishingIcon from './components/FinishingIcon';
import TrackingDashboard from './components/TrackingDashboard';
import ProductionReport from './components/ProductionReport';
import MasterAllocationModule from './components/MasterAllocationModule';
import FeedbackModule from './components/FeedbackModule';
import KpiAnalyticsModule from './components/KpiAnalyticsModule';
import PWAInstallBanner from './components/PWAInstallBanner';
import NotificationBell from './components/NotificationBell';
import RegistrationForm from './components/RegistrationForm';
import ForcePasswordChange from './components/ForcePasswordChange';
import { canUserAccessMasterAllocation, isMasterUser } from './lib/techPackHelpers';
import { useDynamicMasters } from './lib/masterSync';
import { isIEUser } from './types';
import { findLegacyTargetRollsToDelete } from './lib/inventoryCleanupHelpers';
import { isOnline, useFirestoreOfflineState } from './lib/offlineSync';

export default function App() {
  const offlineState = useFirestoreOfflineState();
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [appUser, setAppUser] = useState<User | null>(null);
  const { masterAccounts: dynamicMasterAccounts } = useDynamicMasters(appUser);
  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [showModuleSelector, setShowModuleSelector] = useState(false);
  const [activeTab, setActiveTab] = useState<Role | 'PROFILE' | 'FABRIC_ISSUE' | 'TRIM_ACCES' | 'DASHBOARD' | 'REPORT' | 'MASTER_ALLOCATION' | 'FEEDBACK' | 'KPI'>('DASHBOARD');
  const [targetContext, setTargetContext] = useState<{ styleCode?: string; planId?: string; orderId?: string; openDetails?: boolean } | null>(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const reqId = params.get('reqId');
      if (reqId) {
        return { orderId: reqId, openDetails: true };
      }
    } catch {
      // Ignore SSR/URL parsing errors
    }
    return null;
  });

  const handleNavigate = (
    tab: Role | 'PROFILE' | 'FABRIC_ISSUE' | 'TRIM_ACCES' | 'DASHBOARD' | 'REPORT' | 'MASTER_ALLOCATION' | 'FEEDBACK' | 'KPI',
    context?: { styleCode?: string; planId?: string; orderId?: string; openDetails?: boolean }
  ) => {
    setActiveTab(tab);
    if (context) {
      setTargetContext(context);
      try {
        const url = new URL(window.location.href);
        if (context.orderId && context.openDetails) {
          url.searchParams.set('reqId', context.orderId);
        } else {
          url.searchParams.delete('reqId');
        }
        window.history.replaceState({}, '', url.toString());
      } catch {
        // Safe fallback
      }
    }
    setSidebarOpen(false);
    setSidebarHoverOpen(false);
  };
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarHoverOpen, setSidebarHoverOpen] = useState(false);
  const [sidebarTriggerMode, setSidebarTriggerMode] = useState<'pinned' | 'hover'>('pinned');
  const [useEmail, setUseEmail] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [showUserMenu, setShowUserMenu] = useState(false);
  const [showRegistration, setShowRegistration] = useState(false);
  const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSuccess, setPwSuccess] = useState<string | null>(null);
  const [pwSubmitting, setPwSubmitting] = useState(false);

  const sidebarRef = useRef<HTMLDivElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const hoverCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverRafRef = useRef<number | null>(null);
  const suppressHoverUntilRef = useRef<number>(0);

  const clearHoverCloseTimer = () => {
    if (hoverCloseTimerRef.current) {
      clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
    if (hoverRafRef.current !== null) {
      cancelAnimationFrame(hoverRafRef.current);
      hoverRafRef.current = null;
    }
  };

  const openSidebarOnHover = () => {
    if (typeof window === 'undefined' || window.innerWidth < 768) return;
    if (sidebarOpen || sidebarHoverOpen) return;
    if (Date.now() < suppressHoverUntilRef.current) return;
    clearHoverCloseTimer();
    if (sidebarTriggerMode !== 'hover') {
      setSidebarTriggerMode('hover');
      hoverRafRef.current = requestAnimationFrame(() => {
        hoverRafRef.current = null;
        setSidebarHoverOpen(true);
      });
    } else {
      setSidebarHoverOpen(true);
    }
  };

  const scheduleHoverClose = () => {
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = setTimeout(() => {
      setSidebarHoverOpen(false);
    }, 180);
  };

  const foldSidebar = (suppressHoverMs: number = 350) => {
    clearHoverCloseTimer();
    suppressHoverUntilRef.current = Date.now() + suppressHoverMs;
    setSidebarOpen(false);
    setSidebarHoverOpen(false);
  };

  // Auto-fold left sidebar when clicking anywhere outside (desktop & mobile)
  useEffect(() => {
    const isMenuVisible = sidebarOpen || sidebarHoverOpen;
    if (!isMenuVisible) return;

    let closeTimeoutId: ReturnType<typeof setTimeout> | null = null;

    function handleClickOutside(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;

      if (sidebarRef.current && sidebarRef.current.contains(target)) {
        return;
      }

      const toggleBtn = document.getElementById('sidebar-toggle-btn');
      if (toggleBtn && toggleBtn.contains(target)) {
        return;
      }

      // Defer slightly so the clicked control in main content handles its click before sidebar folds
      closeTimeoutId = setTimeout(() => {
        clearHoverCloseTimer();
        setSidebarOpen(false);
        setSidebarHoverOpen(false);
      }, 0);
    }

    function handleTouchOutside(event: TouchEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (sidebarRef.current && sidebarRef.current.contains(target)) return;
      const toggleBtn = document.getElementById('sidebar-toggle-btn');
      if (toggleBtn && toggleBtn.contains(target)) return;
      clearHoverCloseTimer();
      setSidebarOpen(false);
      setSidebarHoverOpen(false);
    }

    document.addEventListener('click', handleClickOutside, true);
    document.addEventListener('touchstart', handleTouchOutside, { passive: true });
    return () => {
      if (closeTimeoutId) clearTimeout(closeTimeoutId);
      document.removeEventListener('click', handleClickOutside, true);
      document.removeEventListener('touchstart', handleTouchOutside);
    };
  }, [sidebarOpen, sidebarHoverOpen]);

  // Open sidebar automatically when mouse is pushed to the left edge on desktop
  useEffect(() => {
    function handleWindowMouseMove(event: MouseEvent) {
      if (window.innerWidth < 768) return;
      if (sidebarOpen || sidebarHoverOpen) return;
      if (Date.now() < suppressHoverUntilRef.current) return;
      if (event.clientX <= 12) {
        openSidebarOnHover();
      }
    }

    window.addEventListener('mousemove', handleWindowMouseMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', handleWindowMouseMove);
    };
  }, [sidebarOpen, sidebarHoverOpen, sidebarTriggerMode]);

  useEffect(() => {
    return () => clearHoverCloseTimer();
  }, []);

  // Auto-close user menu if clicked/touched outside
  useEffect(() => {
    function handleOutsideUserMenu(event: MouseEvent | TouchEvent) {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setShowUserMenu(false);
      }
    }

    document.addEventListener('mousedown', handleOutsideUserMenu);
    document.addEventListener('touchstart', handleOutsideUserMenu);
    return () => {
      document.removeEventListener('mousedown', handleOutsideUserMenu);
      document.removeEventListener('touchstart', handleOutsideUserMenu);
    };
  }, []);

  // Close modals, dialog forms and dropdown menus when ESC key is pressed
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' || e.key === 'Esc') {
        if (showChangePasswordModal) {
          setShowChangePasswordModal(false);
          setCurrentPassword('');
          setNewPassword('');
          setConfirmPassword('');
          setPwError(null);
          setPwSuccess(null);
          return;
        }
        if (showUserMenu) {
          setShowUserMenu(false);
          return;
        }
        if (showModuleSelector) {
          setShowModuleSelector(false);
          return;
        }

        // Global fallback: if an open modal overlay with a close or cancel button exists, trigger it
        const closeBtn = document.querySelector<HTMLButtonElement>(
          'div.fixed.z-50 button[title*="Close" i], div.fixed.z-50 button[title*="Discard" i], div.fixed.z-50 button:has(svg.lucide-x), div.fixed.inset-0 button:has(svg.lucide-x)'
        );
        if (closeBtn) {
          closeBtn.click();
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showChangePasswordModal, showUserMenu, showModuleSelector]);

  useEffect(() => {
    // Safety timer: ensures the visual applet never gets stuck on the loading spinner
    const timer = setTimeout(() => {
      setLoading(false);
    }, 2500);

    let unsubscribe = () => {};
    if (auth) {
      try {
        unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
          clearTimeout(timer);
          setUser(firebaseUser);
          if (!firebaseUser) {
            setAppUser(null);
            setLoading(false);
          }
        });
      } catch (authErr) {
        console.warn("Could not attach auth listener:", authErr);
        setLoading(false);
      }
    } else {
      setLoading(false);
    }

    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, []);



  const legacyCleanupDoneRef = useRef<string | null>(null);

  useEffect(() => {
    if (!appUser || !db || !isOnline()) return;
    const canDeleteRolls = appUser.roles?.includes('ADMIN') || appUser.roles?.includes('STORE');
    if (!canDeleteRolls) return;
    if (legacyCleanupDoneRef.current === appUser.uid) return;
    legacyCleanupDoneRef.current = appUser.uid;

    (async () => {
      try {
        const snap = await getDocs(collection(db, 'rolls'));
        const allRolls = snap.docs.map(d => ({ id: d.id, ...d.data() } as Roll));
        const toDelete = findLegacyTargetRollsToDelete(allRolls);
        if (toDelete.length === 0) return;

        for (let i = 0; i < toDelete.length; i += 400) {
          const chunk = toDelete.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach(r => batch.delete(doc(db, 'rolls', r.id)));
          await batch.commit();
        }
      } catch (err) {
        console.warn('Background legacy inventory cleanup skipped:', err);
      }
    })();
  }, [appUser]);

  useEffect(() => {
    if (!user) return;

    if (!db) {
      setLoading(false);
      return;
    }

    setLoading(true);

    const userDocRef = doc(db, 'users', user.uid);

    const unsubscribeDoc = onSnapshot(userDocRef, (userDoc) => {
      if (userDoc.exists()) {
        const userData = { ...userDoc.data(), uid: user.uid } as User;
        const isMasterAdminEmail = user.email?.toLowerCase() === 'frshafi.tex@gmail.com' || user.email?.toLowerCase().includes('admin');
        if (isMasterAdminEmail && !userData.roles?.includes('ADMIN')) {
          userData.roles = Array.from(new Set([...(userData.roles || []), 'ADMIN' as Role]));
          setDoc(userDocRef, { roles: userData.roles }, { merge: true }).catch(console.error);
        }
        setAppUser(userData);
      } else {
        const isMasterAdminEmail = user.email?.toLowerCase() === 'frshafi.tex@gmail.com' || user.email?.toLowerCase().includes('admin');
        if (isMasterAdminEmail) {
          const ownerAdmin: User = {
            uid: user.uid,
            email: user.email,
            displayName: user.displayName || 'Super Admin',
            roles: ['ADMIN', 'MERCHANDISER', 'PLANNER', 'STORE', 'CUTTER', 'SEWING', 'WASH', 'FINISHING'],
            viewOnlyRoles: [],
            mustChangePassword: false
          };
          setDoc(userDocRef, ownerAdmin).catch(console.error);
          setAppUser(ownerAdmin);
        } else {
          setAppUser(null);
        }
      }
      setLoading(false);
    }, (error) => {
      console.error("Error watching user profile document in real-time:", error);
      try {
        handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
      } catch (e) {
        // Safe logging
      }
      setLoading(false);
    });

    return () => unsubscribeDoc();
  }, [user]);

  // Open deep-linked requisition (?reqId=) after refresh or fresh sign-in
  useEffect(() => {
    if (!appUser || appUser.roles?.includes('PENDING')) return;
    if (targetContext?.orderId && targetContext?.openDetails && activeTab !== 'MERCHANDISER') {
      setActiveTab('MERCHANDISER');
    }
  }, [appUser, targetContext, activeTab]);

  // Reactive role transition - immediately locks out or redirects users who lose access to a tab
  useEffect(() => {
    if (!appUser) return;
    const roles = appUser.roles || [];
    const viewOnly = appUser.viewOnlyRoles || [];

    // Pending access screen takes priority
    if (roles.includes('PENDING')) {
      return;
    }

    const isProfileOrPending = activeTab === 'PROFILE' || (activeTab as any) === 'PENDING';
    if (isProfileOrPending) return;

    const masterAccess = isMasterUser(appUser);

    const hasTabAccess = 
      activeTab === 'DASHBOARD' ||
      (activeTab === 'MASTER_ALLOCATION' && canUserAccessMasterAllocation(appUser, dynamicMasterAccounts)) ||
      activeTab === 'REPORT' ||
      (activeTab === 'KPI' && (roles.some(r => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(r)) || viewOnly.some(r => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(r)) || isIEUser(appUser) || appUser?.rolePreset === 'IE'))
        ? true
        : roles.includes('ADMIN')
          ? true
          : activeTab === 'MASTER_ALLOCATION'
            ? false
            : activeTab === 'MERCHANDISER'
              ? roles.includes('MERCHANDISER') || viewOnly.includes('MERCHANDISER') || masterAccess
              : activeTab === 'FABRIC_ISSUE'
                ? roles.includes('FABRIC_ISSUE') || roles.includes('STORE') || viewOnly.includes('FABRIC_ISSUE') || viewOnly.includes('STORE')
                : activeTab === 'TRIM_ACCES'
                  ? roles.includes('TRIM_ACCES') || roles.includes('ADMIN') || viewOnly.includes('TRIM_ACCES')
                  : roles.includes(activeTab as Role) || viewOnly.includes(activeTab as Role);

    if (!hasTabAccess) {
      if (roles.includes('ADMIN')) {
        setActiveTab('ADMIN');
      } else if (roles.length > 0) {
        setActiveTab(roles[0]);
      } else if (viewOnly.length > 0) {
        setActiveTab(viewOnly[0]);
      } else {
        // No roles, restrict access
        setActiveTab('PENDING' as any);
      }
    }
  }, [appUser, activeTab, dynamicMasterAccounts]);

  useEffect(() => {
    let wasDesktop = window.innerWidth >= 768;
    setSidebarOpen(wasDesktop);

    const handleResize = () => {
      const isDesktop = window.innerWidth >= 768;
      if (isDesktop !== wasDesktop) {
        wasDesktop = isDesktop;
        setSidebarTriggerMode('pinned');
        setSidebarHoverOpen(false);
        setSidebarOpen(isDesktop);
      }
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);


  const getCanonicalLoginId = (input: string): string => {
    const cleanInput = input.trim().toLowerCase();
    if (!cleanInput) return input;
    const compactInput = cleanInput.replace(/[\s._-]+/g, '');
    for (const master of MASTER_CREDENTIALS) {
      if (master.loginId.toLowerCase() === cleanInput) return master.loginId;
      if (master.name.toLowerCase() === cleanInput) return master.loginId;
      if (master.name.toLowerCase().replace(/[\s._-]+/g, '') === compactInput) return master.loginId;
      if (
        master.aliases.some(
          a => a.toLowerCase() === cleanInput || a.toLowerCase().replace(/[\s._-]+/g, '') === compactInput
        )
      ) {
        return master.loginId;
      }
    }
    return input;
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setSigningIn(true);
    setAuthError(null);
    try {
      const trimmed = email.trim();
      const lower = trimmed.toLowerCase();
      
      const firebasePassword = password.length < 6 ? `${password}_bclsec` : password;

      if (lower.includes('@')) {
        await signInWithEmailAndPassword(auth, lower, firebasePassword);
      } else {
        const directSlug = lower.replace(/\s+/g, '').replace(/[^a-z0-9_.-]/g, '');
        const directEmail = `${directSlug}@local.app`;
        const canonicalId = getCanonicalLoginId(lower).replace(/\s+/g, '').replace(/[^a-z0-9_.-]/g, '');
        const canonicalEmail = `${canonicalId}@local.app`;

        try {
          await signInWithEmailAndPassword(auth, directEmail, firebasePassword);
        } catch (primaryErr: any) {
          const canFallbackToAlias =
            canonicalEmail !== directEmail &&
            (primaryErr?.code === 'auth/invalid-credential' ||
              primaryErr?.code === 'auth/user-not-found' ||
              primaryErr?.code === 'auth/wrong-password');
          if (!canFallbackToAlias) {
            throw primaryErr;
          }
          await signInWithEmailAndPassword(auth, canonicalEmail, firebasePassword);
        }
      }
    } catch (error: any) {
      const isExpectedCredentialError =
        error?.code === 'auth/invalid-credential' ||
        error?.code === 'auth/wrong-password' ||
        error?.code === 'auth/user-not-found' ||
        error?.code === 'auth/invalid-email';

      if (isExpectedCredentialError) {
        console.warn("Login attempt rejected:", error?.code || error?.message);
      } else {
        console.error("Email login failed:", error);
      }

      if (error.code === 'auth/operation-not-allowed') {
        setAuthError("Email/Password authentication is not enabled in Firebase Console (Authentication -> Sign-in method).");
      } else if (
        error.code === 'auth/invalid-credential' || 
        error.code === 'auth/wrong-password' || 
        error.code === 'auth/user-not-found'
      ) {
        const isLocalId = !email.trim().includes('@');
        setAuthError(
          isLocalId
            ? "Incorrect username or password. Make sure this staff/Pattern Master account has already been created in Admin Panel -> Staff Roster and check your password."
            : "Incorrect email or password. Please verify your credentials."
        );
      } else if (error.code === 'auth/invalid-email') {
        setAuthError("Please enter a valid username or email address.");
      } else if (error.code === 'auth/too-many-requests') {
        setAuthError("This account has been temporarily locked due to too many failed login attempts. Please try again later.");
      } else {
        setAuthError("Incorrect username or password. Please verify your credentials.");
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      setShowUserMenu(false);
      setUser(null);
      setAppUser(null);
      if (auth) {
        await signOut(auth);
      }
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSuccess(null);

    if (newPassword.length < 6) {
      setPwError('New password must be at least 6 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match. Please re-type and verify.');
      return;
    }

    setPwSubmitting(true);
    try {
      const firebaseNewPass = newPassword.length < 6 ? `${newPassword}_bclsec` : newPassword;

      // 1. Update Firebase Auth credential if currentUser exists
      if (auth && auth.currentUser) {
        try {
          await updatePassword(auth.currentUser, firebaseNewPass);
        } catch (authErr: any) {
          if (authErr.code === 'auth/requires-recent-login') {
            if (!currentPassword) {
              setPwError('Firebase requires you to enter your Current Password to re-authenticate this update.');
              setPwSubmitting(false);
              return;
            }
            const userEmail = auth.currentUser.email || (user?.email ? user.email : '');
            if (userEmail) {
              const currentFbPass = currentPassword.length < 6 ? `${currentPassword}_bclsec` : currentPassword;
              const cred = EmailAuthProvider.credential(userEmail, currentFbPass);
              await reauthenticateWithCredential(auth.currentUser, cred);
              await updatePassword(auth.currentUser, firebaseNewPass);
            }
          } else {
            throw authErr;
          }
        }
      }

      // 2. Update Firestore user document
      const targetUid = user?.uid || appUser?.uid;
      if (db && targetUid) {
        try {
          const userDocRef = doc(db, 'users', targetUid);
          await updateDoc(userDocRef, {
            mustChangePassword: false,
            updatedAt: new Date().toISOString()
          });
        } catch (dbErr) {
          console.warn("Could not sync user document:", dbErr);
        }
      }

      // 3. Update in-memory user state
      if (appUser) {
        setAppUser(prev => prev ? ({ ...prev, mustChangePassword: false }) : null);
      }

      setPwSuccess('Password updated successfully! Next time you sign in, please use your new password.');
      setTimeout(() => {
        setShowChangePasswordModal(false);
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setPwSuccess(null);
        setPwError(null);
      }, 1600);
    } catch (err: any) {
      console.error("Password update failed:", err);
      if (err.code === 'auth/wrong-password' || err.code === 'auth/invalid-credential') {
        setPwError('The current password you entered is incorrect.');
      } else if (err.code === 'auth/weak-password') {
        setPwError('New password is too weak. Please enter at least 6 characters.');
      } else {
        setPwError(err.message || 'Failed to update password. Please try again.');
      }
    } finally {
      setPwSubmitting(false);
    }
  };

  const handleSelectRole = async (role: Role) => {
    if (!user) return;
    setSigningIn(true);
    setAuthError(null);
    const userData: User = {
      uid: user.uid,
      email: user.email || '',
      displayName: user.displayName || 'User',
      roles: ['PENDING'], // All new users start as PENDING
    };

    try {
      await setDoc(doc(db, 'users', user.uid), userData);
      setAppUser(userData);
      setActiveTab('PENDING' as any); // Use custom tab for pending
    } catch (error: any) {
      console.error("Role selection failed:", error);
      setAuthError("Failed to select department: " + (error?.message || "Please try again."));
    } finally {
      setSigningIn(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-50 p-4">
        <div className="flex flex-col items-center gap-4 text-center">
          <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin"></div>
          <p className="text-slate-500 font-medium font-mono text-sm uppercase tracking-widest">Loading CUTMAN, Please Wait</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-dvh flex items-center justify-center bg-slate-900 p-4 sm:p-6 overflow-x-hidden relative">
        <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_50%,rgba(99,102,241,0.12),transparent)]" />
        
        <motion.div 
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="max-w-md w-full relative z-10"
        >
          <div className="bg-white rounded-[28px] sm:rounded-[36px] shadow-2xl p-6 sm:p-8 md:p-12 border border-slate-150 relative overflow-hidden">
            <div className="relative z-10 flex flex-col items-center">
              <div className="w-16 h-16 bg-indigo-600 text-white rounded-2xl flex items-center justify-center mb-6 shadow-md rotate-3">
                <Scissors size={32} />
              </div>
              <h1 className="text-3xl md:text-4xl font-black text-slate-900 mb-1 tracking-tighter uppercase italic">CUTMAN</h1>
              <p className="text-xs font-semibold text-slate-500 uppercase tracking-widest mb-6 text-center">
                Sample Tracking System
              </p>

              {/* Error message banner */}
              {authError && (
                <div className="w-full mb-5 p-3.5 bg-rose-50 border border-rose-200 rounded-2xl flex items-start gap-2.5 text-rose-800 text-xs">
                  <span className="shrink-0 text-base">⚠️</span>
                  <div className="flex-1 font-medium leading-relaxed">{authError}</div>
                  <button 
                    type="button" 
                    onClick={() => setAuthError(null)} 
                    className="shrink-0 text-rose-500 hover:text-rose-800 font-black text-xs cursor-pointer ml-1"
                  >
                    ✕
                  </button>
                </div>
              )}

              {showRegistration ? (
                <RegistrationForm onBack={() => setShowRegistration(false)} />
              ) : (
                <>
                  <form onSubmit={handleEmailLogin} className="w-full space-y-4">
                    <div className="space-y-1.5 text-left">
                      <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">Login Username or Email</label>
                      <input 
                        type="text" 
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        className="w-full bg-slate-50 border-2 border-slate-150 rounded-2xl px-5 py-3.5 outline-none focus:border-indigo-600 focus:bg-white transition-all font-bold text-slate-900 text-sm"
                        placeholder="e.g. Shafi"
                      />
                    </div>
                    <div className="space-y-1.5 text-left">
                      <label className="text-[10px] font-black uppercase text-slate-400 ml-3 tracking-widest">Password</label>
                      <div className="relative">
                        <input 
                          type={showLoginPassword ? 'text' : 'password'} 
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          className="w-full bg-slate-50 border-2 border-slate-150 rounded-2xl pl-5 pr-12 py-3.5 outline-none focus:border-indigo-600 focus:bg-white transition-all font-bold text-slate-900 text-sm"
                          placeholder="••••••••"
                        />
                        <button
                          type="button"
                          onClick={() => setShowLoginPassword(prev => !prev)}
                          aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                          title={showLoginPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-4 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer p-1"
                        >
                          {showLoginPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                        </button>
                      </div>
                    </div>
                    <button 
                      type="submit"
                      disabled={signingIn}
                      className="w-full bg-indigo-600 hover:bg-slate-900 text-white py-4 rounded-2xl font-black text-xs uppercase tracking-widest shadow-md transition-all cursor-pointer disabled:opacity-50"
                    >
                      {signingIn ? 'Verifying...' : 'Login to Dashboard'}
                    </button>
                  </form>
                  <button
                    onClick={() => setShowRegistration(true)}
                    className="mt-4 text-slate-400 hover:text-indigo-600 font-bold text-xs uppercase tracking-widest transition-colors cursor-pointer"
                  >
                    Request Access
                  </button>
                </>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    );
  }

  if (appUser?.mustChangePassword) {
    return (
      <ForcePasswordChange 
        user={appUser} 
        onComplete={() => {
          setAppUser(prev => prev ? ({ ...prev, mustChangePassword: false }) : null);
        }} 
      />
    );
  }

  if (!appUser || showModuleSelector) {
    const isNewUser = !appUser;
    
    // Filter available modules based on user roles
    const availableModules = [
      { id: 'DASHBOARD', name: 'Tracking Dashboard', icon: Activity, desc: 'Interactive style & batch progress overview' },
      { id: 'MERCHANDISER', name: 'Merchandiser', icon: ShoppingCart, desc: 'Handle orders and styles' },
      { id: 'STORE', name: 'Store Room', icon: Package, desc: 'Manage fabric inventory' },
      { id: 'TRIM_ACCES', name: 'Trim & Acces.', icon: Tags, desc: 'Receive & track style accessories' },
      { id: 'FABRIC_ISSUE', name: 'Fabric Issue', icon: MoveRight, desc: 'Issue fabric rolls' },
      { id: 'PLANNER', name: 'Planner', icon: LayoutDashboard, desc: 'Optimize production cuts' },
      { id: 'CUTTER', name: 'Cutting Floor', icon: Scissors, desc: 'Execute cutting jobs' },
      { id: 'SEWING', name: 'Sewing', icon: SewingIcon, desc: 'Start and end sewing processes' },
      { id: 'WASH', name: 'Wash Status', icon: WashIcon, desc: 'Start and end wash processes' },
      { id: 'FINISHING', name: 'Finishing Status', icon: FinishingIcon, desc: 'Start and end garment finishing' },
      ...(appUser?.roles?.includes('ADMIN') ? [{ id: 'ADMIN', name: 'Administrator', icon: Shield, desc: 'System-wide management' }] : []),
    ].filter(module => {
      // If it's a completely new user with no profile, show everything so they can pick their initial role
      if (isNewUser) return true;
      if (module.id === 'DASHBOARD') return true;
      if (appUser.roles?.includes('ADMIN')) return true;
      // If they have a profile, only show modules they have access to (either edit or view-only)
      const editRoles = appUser.roles || [];
      const viewOnly = appUser.viewOnlyRoles || [];
      
      if (module.id === 'MERCHANDISER') {
        return editRoles.includes('MERCHANDISER') || viewOnly.includes('MERCHANDISER') || isMasterUser(appUser);
      }
      if (module.id === 'FABRIC_ISSUE') {
        return editRoles.includes('FABRIC_ISSUE') || editRoles.includes('STORE') || viewOnly.includes('FABRIC_ISSUE') || viewOnly.includes('STORE');
      }
      if (module.id === 'TRIM_ACCES') {
        return editRoles.includes('TRIM_ACCES') || editRoles.includes('ADMIN') || viewOnly.includes('TRIM_ACCES');
      }
      return editRoles.includes(module.id as Role) || viewOnly.includes(module.id as Role);
    });

    return (
      <div className="min-h-dvh bg-slate-50 flex items-center justify-center p-4 sm:p-6">
        <div className="max-w-2xl w-full">
          <div className="text-center mb-6 sm:mb-8">
            <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tighter uppercase mb-2">
              {isNewUser ? 'Select Your Department' : 'Switch Department'}
            </h2>
            <p className="text-slate-500 font-medium text-sm">
              {isNewUser 
                ? 'Choose your functional area to access the relevant tools.' 
                : 'Move to a different authorized area of the production line.'}
            </p>
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4 relative">
            {signingIn && (
              <div className="absolute inset-0 bg-slate-50/50 backdrop-blur-[2px] z-10 flex items-center justify-center rounded-3xl">
                <div className="bg-white p-6 rounded-2xl shadow-xl flex flex-col items-center gap-4 border border-slate-200">
                  <div className="w-8 h-8 border-4 border-brand-accent border-t-transparent rounded-full animate-spin"></div>
                  <p className="text-sm font-bold text-slate-900 uppercase tracking-widest">Configuring Profile...</p>
                </div>
              </div>
            )}
            {availableModules.map((role) => (
              <motion.button
                key={role.id}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.98 }}
                disabled={signingIn}
                onClick={() => {
                  if (isNewUser) {
                    handleSelectRole(role.id as Role);
                  } else {
                    setActiveTab(role.id as Role);
                    setShowModuleSelector(false);
                  }
                }}
                className={`bg-white p-5 sm:p-8 rounded-2xl sm:rounded-3xl border-2 transition-all text-left shadow-sm hover:shadow-xl group relative overflow-hidden ${signingIn ? 'opacity-50 grayscale' : 'border-slate-100 hover:border-brand-accent'}`}
              >
                <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:opacity-10 transition-opacity">
                  <role.icon size={80} />
                </div>
                <div className="flex items-center gap-4 mb-4 text-slate-400 group-hover:text-brand-accent transition-colors">
                  <div className="p-3 bg-slate-50 rounded-2xl group-hover:bg-brand-accent/10 transition-colors">
                    <role.icon size={28} />
                  </div>
                  <h3 className="text-xl font-black text-slate-900 uppercase tracking-tighter">{role.name}</h3>
                </div>
                <p className="text-sm text-slate-500 font-medium leading-relaxed">{role.desc}</p>
                <div className="mt-6 flex items-center gap-2 text-[10px] font-black text-brand-accent uppercase tracking-widest opacity-0 group-hover:opacity-100 transition-opacity">
                  Access Portal <ChevronRight size={12} />
                </div>
              </motion.button>
            ))}
          </div>

          {!isNewUser && availableModules.length === 0 && (
             <div className="bg-amber-50 border border-amber-200 p-8 rounded-3xl text-center">
                <Shield className="mx-auto text-amber-500 mb-4" size={40} />
                <p className="text-amber-800 font-bold uppercase tracking-tight">No Active Permissions</p>
                <p className="text-amber-600 text-sm mt-2 font-medium">Please contact admin to assign your roles.</p>
             </div>
          )}

          <div className="mt-12 text-center flex flex-col gap-4 items-center">
            {!isNewUser && (
              <button 
                onClick={() => setShowModuleSelector(false)}
                className="text-indigo-600 hover:text-indigo-800 font-bold text-xs uppercase tracking-widest transition-colors flex items-center gap-2"
              >
                <ArrowLeft size={14} /> Back to current view
              </button>
            )}
            <button 
              onClick={handleLogout}
              className="text-slate-400 hover:text-rose-500 font-bold text-xs uppercase tracking-widest transition-colors flex items-center gap-2"
            >
              <LogOut size={14} /> Sign out of system
            </button>
          </div>
        </div>
      </div>
    );
  }

  const renderModule = () => {
    if (appUser?.roles?.includes('PENDING')) {
      return (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-20 h-20 bg-amber-100 text-amber-600 rounded-3xl flex items-center justify-center mb-6 animate-pulse">
            <Shield size={40} />
          </div>
          <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tighter mb-2">Access Pending</h2>
          <p className="text-slate-500 max-w-md mx-auto font-medium">
            Your profile has been created. An administrator needs to verify your account and assign your departments before you can proceed.
          </p>
          <button 
            onClick={handleLogout}
            className="mt-8 px-6 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 rounded-xl text-xs font-black uppercase tracking-widest transition-all"
          >
            Sign Out
          </button>
        </div>
      );
    }

    const hasAccess = (r: Role | 'FABRIC_ISSUE' | 'TRIM_ACCES' | 'DASHBOARD' | 'REPORT' | 'MASTER_ALLOCATION' | 'FEEDBACK' | 'KPI' | 'PROFILE') => {
      if (r === 'PROFILE' || r === 'DASHBOARD' || r === 'REPORT' || r === 'FEEDBACK') return true;
      if (r === 'MASTER_ALLOCATION') return canUserAccessMasterAllocation(appUser, dynamicMasterAccounts);
      if (appUser?.roles?.includes('ADMIN')) return true;
      const editRoles = appUser?.roles || [];
      const viewOnly = appUser?.viewOnlyRoles || [];

      if (r === 'KPI') {
        return (
          editRoles.some(role => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(role)) ||
          viewOnly.some(role => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(role)) ||
          isIEUser(appUser) ||
          appUser?.rolePreset === 'IE'
        );
      }

      if (r === 'MERCHANDISER') {
        return (
          editRoles.includes('MERCHANDISER') ||
          viewOnly.includes('MERCHANDISER') ||
          isMasterUser(appUser)
        );
      }

      if (r === 'FABRIC_ISSUE') {
        return (
          editRoles.includes('FABRIC_ISSUE') || 
          editRoles.includes('STORE') ||
          viewOnly.includes('FABRIC_ISSUE') ||
          viewOnly.includes('STORE')
        );
      }
      if (r === 'TRIM_ACCES') {
        return (
          editRoles.includes('TRIM_ACCES') || 
          editRoles.includes('ADMIN') ||
          viewOnly.includes('TRIM_ACCES')
        );
      }
      return editRoles.includes(r as Role) || viewOnly.includes(r as Role);
    };

    if (!hasAccess(activeTab)) {
      return (
        <div className="flex flex-col items-center justify-center py-20 text-center">
          <div className="w-20 h-20 bg-rose-100 text-rose-600 rounded-3xl flex items-center justify-center mb-6">
            <Shield size={40} />
          </div>
          <h2 className="text-2xl font-black text-slate-900 uppercase tracking-tighter mb-2">Permission Denied</h2>
          <p className="text-slate-500 max-w-md mx-auto font-medium">
            You do not have access to the {activeTab} department. Please contact an administrator if you believe this is an error.
          </p>
        </div>
      );
    }

    switch (activeTab) {
      case 'DASHBOARD': return <TrackingDashboard user={appUser!} onNavigate={handleNavigate} />;
      case 'MASTER_ALLOCATION': return <MasterAllocationModule user={appUser!} />;
      case 'REPORT': return <ProductionReport user={appUser!} />;
      case 'FEEDBACK': return <FeedbackModule user={appUser!} />;
      case 'KPI': return <KpiAnalyticsModule user={appUser!} />;
      case 'MERCHANDISER': return (
        <MerchandiserModule
          user={appUser!}
          initialOrderId={targetContext?.orderId}
          openDetails={targetContext?.openDetails}
          onClearContext={() => {
            setTargetContext(null);
            try {
              const url = new URL(window.location.href);
              url.searchParams.delete('reqId');
              window.history.replaceState({}, '', url.toString());
            } catch {
              // Ignore
            }
          }}
        />
      );
      case 'STORE': return <StoreModule user={appUser!} />;
      case 'TRIM_ACCES': return <TrimModule user={appUser!} />;
      case 'FABRIC_ISSUE': return <FabricIssueModule user={appUser!} />;
      case 'PLANNER': return <PlannerModule user={appUser!} />;
      case 'CUTTER': return (
        <CuttingModule 
          user={appUser!} 
          initialSearchTerm={targetContext?.styleCode} 
          initialJobId={targetContext?.planId}
          onClearContext={() => setTargetContext(null)} 
        />
      );
      case 'SEWING': return (
        <SewingModule 
          user={appUser!} 
          initialSearchTerm={targetContext?.styleCode} 
          initialPlanId={targetContext?.planId}
          onClearContext={() => setTargetContext(null)} 
        />
      );
      case 'WASH': return (
        <WashModule 
          user={appUser!} 
          initialSearchTerm={targetContext?.styleCode} 
          initialPlanId={targetContext?.planId}
          onClearContext={() => setTargetContext(null)} 
        />
      );
      case 'FINISHING': return (
        <FinishingModule 
          user={appUser!} 
          initialSearchTerm={targetContext?.styleCode} 
          initialPlanId={targetContext?.planId}
          onClearContext={() => setTargetContext(null)} 
        />
      );
      case 'ADMIN': return <AdminModule user={appUser!} />;
      default: return null;
    }
  };

  return (
    <div className="min-h-dvh h-dvh w-full max-w-full bg-slate-100 flex font-sans text-slate-800 overflow-hidden relative pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
      <PWAInstallBanner />
      {/* Mobile Sidebar Backdrop Overlay */}
      {sidebarOpen && (
        <div 
          className="md:hidden fixed inset-0 bg-slate-950/60 backdrop-blur-[2px] z-40 transition-opacity duration-300 cursor-pointer pointer-events-auto"
          onClick={() => foldSidebar()}
          onTouchStart={() => foldSidebar()}
        />
      )}

      {/* Desktop Left-Edge Hover Sensor Strip (opens sidebar when pushing mouse to left edge) */}
      {!sidebarOpen && !sidebarHoverOpen && (
        <div
          aria-hidden="true"
          onMouseEnter={openSidebarOnHover}
          className="hidden md:block fixed inset-y-0 left-0 w-3 z-40"
        />
      )}

      {/* Sidebar Nav Drawer */}
      <aside 
        ref={sidebarRef}
        onMouseEnter={() => {
          if (sidebarTriggerMode === 'hover') {
            clearHoverCloseTimer();
          }
        }}
        onMouseLeave={(e) => {
          if (sidebarTriggerMode === 'hover' && !sidebarOpen) {
            // Do not close if cursor hits the exact 0px left screen edge
            if (e.clientX <= 2) return;
            scheduleHoverClose();
          }
        }}
        className={`
          fixed inset-y-0 left-0 z-50 flex flex-col shrink-0 h-full overflow-hidden bg-slate-900 border-r border-slate-850 text-white
          ${
            sidebarTriggerMode === 'hover'
              ? `w-64 transition-transform duration-200 ease-out ${sidebarHoverOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full'}`
              : `md:relative md:translate-x-0 transition-all duration-300 ease-in-out ${
                  sidebarOpen ? 'translate-x-0 w-64 shadow-2xl md:shadow-none' : '-translate-x-full w-64 md:w-0 md:border-r-0'
                }`
          }
        `}
      >
        <div className="w-64 flex flex-col h-full shrink-0">
          <div 
            onClick={() => {
              setActiveTab('DASHBOARD');
              foldSidebar();
            }}
            className="p-6 border-b border-slate-800 cursor-pointer select-none group hover:bg-slate-850/50 transition-all duration-200"
            title="Go to Tracking Dashboard"
          >
            <h1 className="text-xl font-bold tracking-tight text-brand-accent-light group-hover:text-brand-accent transition-colors">
              CUTMAN <span className="text-white font-light text-sm uppercase tracking-widest">v1.0</span>
            </h1>
            <p className="text-[10px] text-slate-400 mt-1 uppercase tracking-widest font-bold group-hover:text-slate-300 transition-colors">Production Workflow</p>
          </div>

          <nav className="flex-1 py-3 overflow-y-auto sidebar-scrollbar space-y-4">
            {[
              {
                title: 'Overview',
                items: [
                  { id: 'DASHBOARD', name: 'Tracking Dashboard', icon: Activity },
                  { id: 'KPI', name: 'KPI & Analytics', icon: TrendingUp },
                ]
              },
              {
                title: 'Operation',
                items: [
                  { id: 'MERCHANDISER', name: 'Merchandiser', icon: ShoppingCart },
                  { id: 'MASTER_ALLOCATION', name: 'Master Allocation', icon: UserIcon },
                  { id: 'STORE', name: 'Store / Inventory', icon: Package },
                  { id: 'TRIM_ACCES', name: 'Trim & Acces.', icon: Tags },
                  { id: 'FABRIC_ISSUE', name: 'Fabric Issue', icon: MoveRight },
                  { id: 'PLANNER', name: 'Planner', icon: LayoutDashboard },
                  { id: 'CUTTER', name: 'Cutting Floor', icon: Scissors },
                  { id: 'SEWING', name: 'Sewing', icon: SewingIcon },
                  { id: 'WASH', name: 'Wash Status', icon: WashIcon },
                  { id: 'FINISHING', name: 'Finishing Status', icon: FinishingIcon },
                  { id: 'FEEDBACK', name: 'Feedback', icon: MessageSquare },
                  ...(appUser?.roles?.includes('ADMIN') ? [{ id: 'ADMIN', name: 'Admin Panel', icon: Shield }] : []),
                ]
              },
              {
                title: 'Report',
                items: [
                  { id: 'REPORT', name: 'Production Report', icon: FileSpreadsheet },
                ]
              }
            ].map((section) => {
              const editRoles = appUser?.roles || [];
              const viewOnly = appUser?.viewOnlyRoles || [];

              const visibleItems = section.items.filter((tab) => {
                if (tab.id === 'ADMIN' && !appUser?.roles?.includes('ADMIN')) return false;

                const hasTabAccess = 
                  tab.id === 'DASHBOARD' || tab.id === 'REPORT' || tab.id === 'FEEDBACK'
                    ? true
                    : tab.id === 'MASTER_ALLOCATION'
                      ? canUserAccessMasterAllocation(appUser, dynamicMasterAccounts)
                      : tab.id === 'KPI'
                        ? editRoles.some(role => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(role)) ||
                          viewOnly.some(role => ['ADMIN', 'MERCHANDISER', 'PLANNER'].includes(role)) ||
                          isIEUser(appUser) ||
                          appUser?.rolePreset === 'IE'
                        : editRoles.includes('ADMIN')
                          ? true
                            : tab.id === 'MERCHANDISER'
                              ? editRoles.includes('MERCHANDISER') || viewOnly.includes('MERCHANDISER') || isMasterUser(appUser)
                              : tab.id === 'FABRIC_ISSUE'
                                ? editRoles.includes('FABRIC_ISSUE') || editRoles.includes('STORE') || viewOnly.includes('FABRIC_ISSUE') || viewOnly.includes('STORE')
                                : tab.id === 'TRIM_ACCES'
                                  ? editRoles.includes('TRIM_ACCES') || editRoles.includes('ADMIN') || viewOnly.includes('TRIM_ACCES')
                                  : editRoles.includes(tab.id as Role) || viewOnly.includes(tab.id as Role);

                return hasTabAccess;
              });

              if (visibleItems.length === 0) return null;

              return (
                <div key={section.title} className="space-y-1">
                  <div className="px-6 py-1.5 flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 font-mono">
                      {section.title}
                    </span>
                  </div>
                  {visibleItems.map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => {
                        setActiveTab(tab.id as any);
                        foldSidebar();
                      }}
                      className={`w-full flex items-center px-6 py-2.5 transition-all border-l-4 gap-3 text-left ${
                        activeTab === tab.id 
                          ? 'bg-slate-800 border-brand-accent text-white font-medium' 
                          : 'text-slate-400 hover:bg-slate-800/60 hover:text-white border-transparent'
                      }`}
                    >
                      <tab.icon size={16} />
                      <span className="text-xs font-medium">{tab.name}</span>
                    </button>
                  ))}
                </div>
              );
            })}
          </nav>

          {/* Quick Account Actions Footer */}
          <div className="p-4 border-t border-slate-800 space-y-1.5 bg-slate-900/90 shrink-0">
            <button
              type="button"
              onClick={() => {
                foldSidebar();
                setPwError(null);
                setPwSuccess(null);
                setCurrentPassword('');
                setNewPassword('');
                setConfirmPassword('');
                setShowChangePasswordModal(true);
              }}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-xs font-bold text-slate-300 hover:text-white hover:bg-slate-800 transition-all cursor-pointer"
            >
              <KeyRound size={15} className="text-indigo-400 shrink-0" />
              <span>Change Password</span>
            </button>
            <button
              type="button"
              onClick={() => {
                foldSidebar();
                handleLogout();
              }}
              className="w-full flex items-center gap-3 px-3 py-2 rounded-xl text-xs font-bold text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 transition-all cursor-pointer"
            >
              <LogOut size={15} className="shrink-0" />
              <span>Sign Out</span>
            </button>
          </div>

        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <header className="h-14 sm:h-16 bg-white border-b border-slate-200 flex items-center justify-between gap-2 px-3 sm:px-8 shadow-sm shrink-0">
          <div className="flex items-center gap-2 sm:gap-4 text-[11px] sm:text-xs font-medium min-w-0 flex-1">
            <button
              id="sidebar-toggle-btn"
              onClick={() => {
                const currentlyVisible = sidebarOpen || sidebarHoverOpen;
                if (currentlyVisible) {
                  foldSidebar();
                } else {
                  clearHoverCloseTimer();
                  setSidebarTriggerMode('pinned');
                  setSidebarHoverOpen(false);
                  setSidebarOpen(true);
                }
              }}
              className="p-2 -ml-1 sm:-ml-2 rounded-xl text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-all cursor-pointer flex items-center justify-center shrink-0 min-h-[40px] min-w-[40px]"
              title={sidebarOpen || sidebarHoverOpen ? "Hide Sidebar" : "Show Sidebar"}
            >
              <Menu size={20} />
            </button>
            <span className="text-slate-400 hidden sm:inline shrink-0">Garment Portal</span>
            <span className="text-slate-300 hidden sm:inline shrink-0">/</span>
            <span className="font-bold text-slate-900 tracking-tight truncate">
              {activeTab === 'ADMIN' ? 'ADMIN PANEL' : activeTab === 'REPORT' ? 'PRODUCTION REPORT' : activeTab === 'MASTER_ALLOCATION' ? 'MASTER ALLOCATION' : activeTab === 'FEEDBACK' ? 'STYLE FEEDBACK' : activeTab === 'KPI' ? 'KPI & ANALYTICS' : `${activeTab} DASHBOARD`}
            </span>
          </div>
          
          <div className="flex items-center gap-2 sm:gap-3 relative shrink-0" ref={userMenuRef}>
            <div className="hidden sm:flex flex-col text-right pr-3 border-r border-slate-200">
              <p className="text-[11px] font-bold text-slate-800 uppercase tracking-tight truncate max-w-[140px] sm:max-w-xs font-mono" title={user?.email || ''}>
                {appUser?.displayName || (user?.email ? user.email.split('@')[0].toUpperCase() : 'USER SESSION')}
              </p>
              <span className="text-[9px] font-black text-indigo-600 uppercase tracking-widest leading-none mt-0.5">
                {(() => {
                  const preset = detectUserRolePreset(appUser);
                  const found = ROLE_PRESETS.find(p => p.id === preset);
                  if (found) return found.label.toUpperCase();
                  if (preset === 'ADMIN') return 'ADMIN';
                  return appUser?.roles?.[0] || (appUser?.viewOnlyRoles?.length ? 'VIEW ONLY' : 'MEMBER');
                })()}
              </span>
            </div>

            {/* Requisition Notification Bell */}
            {appUser && !appUser.roles?.includes('PENDING') && (
              <NotificationBell key={appUser.uid} user={appUser} onNavigate={handleNavigate} />
            )}

            <button 
              type="button"
              onClick={() => setShowUserMenu(!showUserMenu)}
              className="flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-full bg-slate-50 hover:bg-indigo-50/80 border border-slate-200 hover:border-indigo-300 shadow-xs hover:shadow-md transition-all duration-200 cursor-pointer focus:outline-none focus:ring-2 focus:ring-indigo-500/20 active:scale-95 group"
              title="Account Menu: Change Password & Sign Out"
            >
              <div className="relative">
                <div className="w-8 h-8 rounded-full bg-linear-to-tr from-indigo-600 to-indigo-500 flex items-center justify-center text-white font-bold text-xs uppercase shadow-xs group-hover:scale-105 transition-transform">
                  {user?.email ? user.email.charAt(0).toUpperCase() : <UserIcon size={16} />}
                </div>
                <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 bg-emerald-500 border-2 border-white rounded-full"></span>
              </div>
              <ChevronDown 
                size={14} 
                className={`text-slate-400 group-hover:text-indigo-600 transition-transform duration-200 ${showUserMenu ? 'rotate-180 text-indigo-600' : ''}`} 
              />
            </button>

            {/* Dropdown Menu */}
            {showUserMenu && (
              <div className="absolute right-0 top-full mt-2 w-72 bg-white rounded-2xl shadow-2xl border border-slate-200 py-2 z-50 animate-in fade-in slide-in-from-top-2 duration-150">
                {/* User info card */}
                <div className="px-4 py-3 border-b border-slate-100 bg-slate-50/70 rounded-t-2xl">
                  <p className="text-xs font-bold text-slate-900 truncate">
                    {appUser?.displayName || (user?.email ? user.email.split('@')[0] : 'User Account')}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate font-mono mt-0.5" title={user?.email || ''}>
                    {appUser?.loginSlug || user?.email?.toLowerCase().endsWith('@local.app')
                      ? `Login ID: ${appUser?.loginSlug || user?.email?.split('@')[0]}`
                      : user?.email || 'No email attached'}
                  </p>
                </div>

                {/* Actions */}
                <div className="p-1.5 space-y-1">
                  {/* Change Password */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      setPwError(null);
                      setPwSuccess(null);
                      setCurrentPassword('');
                      setNewPassword('');
                      setConfirmPassword('');
                      setShowChangePasswordModal(true);
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-bold text-slate-700 hover:text-indigo-600 hover:bg-indigo-50/70 transition-all cursor-pointer group"
                  >
                    <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-600 flex items-center justify-center group-hover:bg-indigo-100 transition-colors">
                      <KeyRound size={16} />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-bold text-slate-800 group-hover:text-indigo-900">Change Password</span>
                      <span className="text-[10px] text-slate-400 font-normal">Update your login password</span>
                    </div>
                  </button>

                  <div className="my-1 border-t border-slate-100" />

                  {/* Sign Out */}
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu(false);
                      handleLogout();
                    }}
                    className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left text-xs font-bold text-rose-600 hover:text-rose-700 hover:bg-rose-50 transition-all cursor-pointer group"
                  >
                    <div className="w-8 h-8 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center group-hover:bg-rose-100 transition-colors">
                      <LogOut size={16} />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-bold text-rose-700">Sign Out</span>
                      <span className="text-[10px] text-rose-400 font-normal">Exit your active session</span>
                    </div>
                  </button>
                </div>
              </div>
            )}
          </div>
        </header>

        {(!offlineState.online || offlineState.hasPendingWrites) && (
          <div
            role="status"
            className={`px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2 border-b shrink-0 ${
              !offlineState.online
                ? 'bg-amber-50 text-amber-900 border-amber-200'
                : 'bg-indigo-50 text-indigo-900 border-indigo-200'
            }`}
          >
            {!offlineState.online ? (
              <>
                <WifiOff size={14} className="text-amber-600 shrink-0" />
                <span>
                  Offline mode active — viewing cached data. New &amp; updated records are saved locally
                  {offlineState.pendingWriteCount > 0 ? ` (${offlineState.pendingWriteCount} queued)` : ''} and will sync automatically when reconnected.
                </span>
              </>
            ) : (
              <>
                <RefreshCw size={14} className="text-indigo-600 animate-spin shrink-0" />
                <span>
                  Connection restored — syncing{offlineState.pendingWriteCount > 0 ? ` ${offlineState.pendingWriteCount}` : ''} pending local changes to server...
                </span>
              </>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto overflow-x-hidden p-3 sm:p-6 md:p-8 custom-scrollbar">
          <AnimatePresence mode="wait">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -10 }}
              transition={{ duration: 0.15, ease: "easeOut" }}
              className="max-w-7xl mx-auto min-w-0"
            >
              {appUser && appUser.mustChangePassword ? (
                <ForcePasswordChange user={appUser} onComplete={() => setAppUser(prev => prev ? ({ ...prev, mustChangePassword: false }) : null)} />
              ) : (
                renderModule()
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>

      {/* Change Password Modal */}
      <AnimatePresence>
        {showChangePasswordModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/60 backdrop-blur-xs overflow-y-auto">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="bg-white rounded-3xl shadow-2xl border border-slate-100 max-w-md w-full max-h-[90dvh] overflow-y-auto my-auto"
            >
              <div className="p-6 border-b border-slate-100 flex items-center justify-between bg-slate-50/60">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                    <KeyRound size={20} />
                  </div>
                  <div>
                    <h3 className="text-base font-black text-slate-900 uppercase tracking-tight">Change Password</h3>
                    <p className="text-xs text-slate-500 font-medium">
                      {appUser?.displayName || 'Account'} ({appUser?.loginSlug || (user?.email?.toLowerCase().endsWith('@local.app') ? user.email.split('@')[0] : user?.email)})
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (!pwSubmitting) {
                      setShowChangePasswordModal(false);
                      setPwError(null);
                      setPwSuccess(null);
                    }
                  }}
                  className="w-8 h-8 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-500 flex items-center justify-center transition-colors cursor-pointer"
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleChangePassword} className="p-6 space-y-4">
                {pwError && (
                  <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl font-medium">
                    {pwError}
                  </div>
                )}

                {pwSuccess && (
                  <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs rounded-xl font-medium flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-600 shrink-0" />
                    <span>{pwSuccess}</span>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Current Password <span className="text-slate-400 font-normal lowercase">(if re-auth required)</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showCurrentPw ? 'text' : 'password'}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      placeholder="Enter current password"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCurrentPw(!showCurrentPw)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showCurrentPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    New Password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPw ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPw(!showNewPw)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showNewPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Confirm New Password <span className="text-rose-500">*</span>
                  </label>
                  <div className="relative">
                    <input
                      type={showConfirmPw ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-type new password"
                      className="w-full pl-3.5 pr-10 py-2.5 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-500 bg-slate-50/50"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirmPw(!showConfirmPw)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                    </button>
                  </div>
                  {newPassword && confirmPassword && (
                    <p className={`text-[11px] mt-1 font-semibold ${newPassword === confirmPassword ? 'text-emerald-600' : 'text-rose-500'}`}>
                      {newPassword === confirmPassword ? '✓ Passwords match' : '✗ Passwords do not match'}
                    </p>
                  )}
                </div>

                <div className="pt-2 flex items-center justify-end gap-3">
                  <button
                    type="button"
                    disabled={pwSubmitting}
                    onClick={() => {
                      setShowChangePasswordModal(false);
                      setPwError(null);
                      setPwSuccess(null);
                    }}
                    className="px-4 py-2 rounded-xl text-xs font-bold text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={pwSubmitting || newPassword.length < 6 || newPassword !== confirmPassword}
                    className="px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider bg-indigo-600 hover:bg-indigo-700 text-white shadow-md shadow-indigo-200 disabled:opacity-50 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-2"
                  >
                    {pwSubmitting && <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />}
                    <span>{pwSubmitting ? 'Updating...' : 'Update Password'}</span>
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
