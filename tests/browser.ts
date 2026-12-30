/** The one browser for tests of what people see. CI names its own in CHROMIUM. */
import { chromium } from 'playwright';

export const browser = () => chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chrome' });
