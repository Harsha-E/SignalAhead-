/**
 * Signal Ahead! — Role-Based Access Control (RBAC) Policy Engine
 * Enforces explicit role capabilities across Customer, Driver, Dispatcher, and Admin portals.
 */

export const ROLES = Object.freeze({
  CUSTOMER: 'customer',
  DRIVER: 'driver',
  DISPATCHER: 'dispatcher',
  ADMIN: 'admin',
});

export const ROLE_LIST = Object.freeze([
  ROLES.CUSTOMER,
  ROLES.DRIVER,
  ROLES.DISPATCHER,
  ROLES.ADMIN,
]);

export const CAPABILITIES = Object.freeze({
  TRACK_OWN_PARCEL: 'track:own',
  TRACK_ALL_FLEET: 'track:fleet',
  EDIT_DELIVERY_NOTES: 'orders:notes',
  CREATE_SHIPMENT: 'orders:create',
  MARK_DELIVERED: 'orders:deliver',
  REASSIGN_TRUCK: 'orders:reassign',
  VIEW_POD_PHOTOS: 'photos:view',
  UPLOAD_POD_PHOTOS: 'photos:upload',
  RUN_CHAOS_TESTS: 'network:chaos',
  VIEW_AUDIT_LOGS: 'admin:audit',
});

export const ROLE_META = Object.freeze({
  [ROLES.CUSTOMER]: {
    id: ROLES.CUSTOMER,
    label: 'Customer',
    badge: 'Parcel Recipient',
    summary: 'Track parcels by Waybill ID, update delivery instructions, and inspect verified proof-of-delivery photos.',
    capabilities: new Set([
      CAPABILITIES.TRACK_OWN_PARCEL,
      CAPABILITIES.EDIT_DELIVERY_NOTES,
      CAPABILITIES.VIEW_POD_PHOTOS,
    ]),
  },
  [ROLES.DRIVER]: {
    id: ROLES.DRIVER,
    label: 'Driver',
    badge: 'Field Courier',
    summary: 'Follow canyon route stops, confirm P0 deliveries offline-safe, and capture proof-of-delivery photos.',
    capabilities: new Set([
      CAPABILITIES.TRACK_OWN_PARCEL,
      CAPABILITIES.TRACK_ALL_FLEET,
      CAPABILITIES.MARK_DELIVERED,
      CAPABILITIES.VIEW_POD_PHOTOS,
      CAPABILITIES.UPLOAD_POD_PHOTOS,
      CAPABILITIES.RUN_CHAOS_TESTS,
    ]),
  },
  [ROLES.DISPATCHER]: {
    id: ROLES.DISPATCHER,
    label: 'Dispatcher',
    badge: 'Fleet Operations',
    summary: 'Monitor every canyon truck, create new parcel shipments, reassign routes, and audit delivery proof.',
    capabilities: new Set([
      CAPABILITIES.TRACK_OWN_PARCEL,
      CAPABILITIES.TRACK_ALL_FLEET,
      CAPABILITIES.EDIT_DELIVERY_NOTES,
      CAPABILITIES.CREATE_SHIPMENT,
      CAPABILITIES.MARK_DELIVERED,
      CAPABILITIES.REASSIGN_TRUCK,
      CAPABILITIES.VIEW_POD_PHOTOS,
      CAPABILITIES.UPLOAD_POD_PHOTOS,
      CAPABILITIES.RUN_CHAOS_TESTS,
    ]),
  },
  [ROLES.ADMIN]: {
    id: ROLES.ADMIN,
    label: 'Admin',
    badge: 'Platform Owner',
    summary: 'Full access across RBAC policy matrix, Firebase identity configuration, audit logs, and WebPulse chaos tests.',
    capabilities: new Set(Object.values(CAPABILITIES)),
  },
});

export function can(role, capability) {
  const meta = ROLE_META[role];
  if (!meta) return false;
  return meta.capabilities.has(capability);
}

export function getRoleMeta(role) {
  return ROLE_META[role] || ROLE_META[ROLES.CUSTOMER];
}
