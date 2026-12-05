import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';

// LGCC-Member, shared with the development website. This key is publishable.
export const club = createClient(
  'https://tyulvbgkxnhqqljpwhjk.supabase.co',
  'sb_publishable_KuZdoWM-fkZgfDvteR2_Sg_wEVKXAS8',
  {
    auth: {
      storage: {
        getItem: key => SecureStore.getItemAsync(key),
        setItem: (key, value) => SecureStore.setItemAsync(key, value, {
          keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY
        }),
        removeItem: key => SecureStore.deleteItemAsync(key)
      },
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false
    }
  }
);

function requireData({data,error}) {
  if (error) throw error;
  return data;
}

export async function getMemberProfile(userId) {
  const person = requireData(await club.from('people')
    .select('id,first_name,last_name,active,account_eligible,account_status,membership_id')
    .eq('user_id',userId).maybeSingle());
  if (!person?.active || !person.account_eligible || person.account_status !== 'active' || !person.membership_id) return null;
  const membership = requireData(await club.from('memberships').select('membership_number')
    .eq('id',person.membership_id).eq('active',true).maybeSingle());
  if (!membership) return null;
  return {id:person.id,firstName:person.first_name,lastName:person.last_name,memberNumber:membership.membership_number};
}

export async function getClubSnapshot() {
  const [facilities, restaurant, events] = (await Promise.all([
    club.from('facility_status').select('facility,status,closed_holes,weather_delays'),
    club.from('restaurant_schedule_status').select('status').maybeSingle(),
    club.from('club_events').select('id,name,department_key,start_date,location_note')
      .in('audience',['public','members']).in('status',['scheduled','open','closed'])
      .gte('start_date',new Date().toISOString()).order('start_date').limit(12)
  ])).map(requireData);
  return {
    facilities:facilities.map(row=>row.facility==='restaurant'&&restaurant ? {...row,status:restaurant.status} : row),
    events
  };
}
