// The real SDKs, wired into the bridges. Kept apart from the bridges so tests can load those without native code.
import { Platform } from 'react-native';
import OpenWearables from 'open-wearables';
import { VitalCore } from '@tryvital/vital-core-react-native';
import { VitalHealth } from '@tryvital/vital-health-react-native';
import { createOpenWearablesBridge } from './openWearablesBridge';
import { createJunctionBridge } from './junctionBridge';

export const bridges = {
  open_wearables: createOpenWearablesBridge(OpenWearables, Platform.OS),
  junction: createJunctionBridge({ VitalCore, VitalHealth }, Platform.OS),
};
// Where this phone's health data comes from
export const phoneSources = Platform.OS === 'ios' ? ['apple_health'] : ['health_connect', 'samsung_health'];
