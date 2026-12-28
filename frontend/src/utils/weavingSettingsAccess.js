import { canAccess } from './permissionHelper';
import { MODULE_KEYS } from './moduleConfig';

export const packingAccess = {
  moduleKey: MODULE_KEYS.WEAVING,
  allPermissions: ['weaving.masters.view', 'weaving.masters.edit'],
};

export function weavingSettingsAccess(user) {
  return {
    packing: canAccess({ ...packingAccess, user }),
    manage: canAccess({ moduleKey: MODULE_KEYS.WEAVING, permission: 'weaving.settings.manage', user }),
  };
}
