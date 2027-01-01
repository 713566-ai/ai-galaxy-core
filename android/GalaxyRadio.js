import { registerPlugin } from '@capacitor/core';

/**
 * Native Android radio discovery bridge.
 *
 * Discovery events are hints only. This plugin is not a GAL-NET transport:
 * do not use Bluetooth addresses as node identities or trust credentials.
 */
const GalaxyRadio = registerPlugin('GalaxyRadio');

export default GalaxyRadio;
