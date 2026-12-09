import { matchDrivers } from './driverCalculator';

self.onmessage = (event: MessageEvent<Parameters<typeof matchDrivers>>) => {
  self.postMessage(matchDrivers(...event.data));
};
