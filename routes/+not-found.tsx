import { Redirect } from 'expo-router';

/**
 * A wrong or unknown link (an old notification, a mistyped sumonva://…)
 * lands safely on home instead of expo-router's unmatched-route screen.
 * Valid notification deep links never reach here — they match real routes.
 */
export default function NotFoundScreen() {
  return <Redirect href="/" />;
}
