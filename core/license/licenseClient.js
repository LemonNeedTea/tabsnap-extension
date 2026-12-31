import { APP_CONFIG } from '../../shared/config.js';

const STORAGE_KEY = 'tabsnap_license_state';

function getInstanceName() {
  return `TabSnap-Chrome-${navigator.platform || 'Desktop'}`;
}

export async function getLicenseState() {
  const stored = await chrome.storage.local.get(STORAGE_KEY);
  const state = stored[STORAGE_KEY] || {
    isPro: false,
    licenseKey: '',
    instanceId: '',
    lastValidatedAt: 0,
    isDevKey: false,
  };

  if (
    state.isPro &&
    !state.isDevKey &&
    state.licenseKey &&
    Date.now() - (state.lastValidatedAt || 0) > APP_CONFIG.licenseApi.revalidateIntervalMs
  ) {
    try {
      const refreshed = await validateLicense(state.licenseKey, state.instanceId);
      return refreshed;
    } catch {
      return state;
    }
  }
  return state;
}

export async function activateLicense(rawKey) {
  const key = String(rawKey || '').trim();
  if (!key) {
    return { ok: false, error: 'Please enter a valid license key.' };
  }

  if (APP_CONFIG.devBypassKey && key.toUpperCase() === APP_CONFIG.devBypassKey) {
    const devState = {
      isPro: true,
      licenseKey: key.toUpperCase(),
      instanceId: 'dev-local',
      lastValidatedAt: Date.now(),
      isDevKey: true,
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: devState });
    return { ok: true, state: devState };
  }

  try {
    const res = await fetch(APP_CONFIG.licenseApi.activateUrl, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        license_key: key,
        instance_name: getInstanceName(),
      }),
    });

    const data = await res.json();
    if (!res.ok || !data.activated) {
      return {
        ok: false,
        error: data.error || 'License activation failed. Check your key and try again.',
      };
    }

    const nextState = {
      isPro: true,
      licenseKey: key,
      instanceId: data.instance?.id || '',
      lastValidatedAt: Date.now(),
      isDevKey: false,
    };
    await chrome.storage.local.set({ [STORAGE_KEY]: nextState });
    return { ok: true, state: nextState };
  } catch (err) {
    return {
      ok: false,
      error: `Network error while verifying license: ${err.message}`,
    };
  }
}

export async function validateLicense(key, instanceId) {
  const res = await fetch(APP_CONFIG.licenseApi.validateUrl, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      license_key: key,
      ...(instanceId ? { instance_id: instanceId } : {}),
    }),
  });
  const data = await res.json();
  const isValid = Boolean(res.ok && data.valid);
  const nextState = {
    isPro: isValid,
    licenseKey: isValid ? key : '',
    instanceId: isValid ? instanceId : '',
    lastValidatedAt: Date.now(),
    isDevKey: false,
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: nextState });
  return nextState;
}

export async function deactivateLicense() {
  const state = await getLicenseState();
  if (state.isPro && !state.isDevKey && state.licenseKey && state.instanceId) {
    try {
      await fetch(APP_CONFIG.licenseApi.deactivateUrl, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          license_key: state.licenseKey,
          instance_id: state.instanceId,
        }),
      });
    } catch {
      // Proceed with local clear even if offline
    }
  }
  const emptyState = {
    isPro: false,
    licenseKey: '',
    instanceId: '',
    lastValidatedAt: 0,
    isDevKey: false,
  };
  await chrome.storage.local.set({ [STORAGE_KEY]: emptyState });
  return emptyState;
}
