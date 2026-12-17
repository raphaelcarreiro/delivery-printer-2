import { readActiveRestaurantUuid } from '../uiPreferences';

export function onActiveRestaurant(): string | null {
  return readActiveRestaurantUuid();
}
