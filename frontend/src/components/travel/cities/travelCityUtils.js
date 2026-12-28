import { stayCalendarDate } from '../umrah/umrahStayNights';

export const normalizeCityName = (value = '') =>
  String(value || '').trim().replace(/\s+/g, ' ');

export const getNormalizedCityKey = (value = '') => normalizeCityName(value).toLocaleLowerCase();

export const buildCitySuggestions = (cities = [], hotels = []) => {
  const suggestions = new Map();

  cities.forEach((city) => {
    if (city?.isDeleted === true || city?.isActive === false) return;
    const name = normalizeCityName(city?.name);
    const key = getNormalizedCityKey(name);
    if (key) suggestions.set(key, { ...city, name });
  });

  hotels.forEach((hotel) => {
    if (hotel?.isDeleted === true || hotel?.isActive === false) return;
    const name = normalizeCityName(hotel?.city);
    const key = getNormalizedCityKey(name);
    if (key && !suggestions.has(key)) {
      suggestions.set(key, {
        _id: `legacy-city:${key}`,
        name,
        country: hotel?.country || '',
        isLegacyHotelCity: true,
      });
    }
  });

  return [...suggestions.values()].sort((a, b) => a.name.localeCompare(b.name));
};

export const filterHotelsByCity = (hotels = [], city = '') => {
  const cityKey = getNormalizedCityKey(city);
  const activeHotels = hotels.filter(
    (hotel) => hotel?.isDeleted !== true && hotel?.isActive !== false
  );
  if (!cityKey) return activeHotels;
  return activeHotels.filter((hotel) => getNormalizedCityKey(hotel?.city) === cityKey);
};

export const applyHotelSelection = (details = {}, hotel = null) => ({
  ...details,
  hotelId: hotel?._id || '',
  hotelDisplayName: hotel?.name || '',
  city: normalizeCityName(hotel?.city || details.city),
});

export const applyHotelCityChange = (details = {}, city = '', hotels = []) => {
  const nextCity = normalizeCityName(city);
  const selectedHotel = hotels.find(
    (hotel) => String(hotel?._id) === String(details.hotelId?._id || details.hotelId || '')
  );
  const hotelMatches =
    !selectedHotel || !nextCity || getNormalizedCityKey(selectedHotel.city) === getNormalizedCityKey(nextCity);

  return {
    ...details,
    city: nextCity,
    hotelId: hotelMatches ? details.hotelId || '' : '',
    hotelDisplayName: hotelMatches ? details.hotelDisplayName || '' : '',
  };
};

export const appendHotelBookingItem = (formState = {}, createHotelItem) => {
  const items = formState.bookingItems || [];
  const previous = [...items].reverse().find((item) => item.itemType === 'hotel');
  const hotel = createHotelItem('hotel');
  return {
    ...formState,
    serviceType: 'mixed',
    bookingItems: [...items, {
      ...hotel,
      hotelDetails: { ...hotel.hotelDetails, checkIn: stayCalendarDate(previous?.hotelDetails?.checkOut) },
    }],
  };
};

const countryCodes = ('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ ' +
  'CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR ' +
  'GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT ' +
  'JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ ' +
  'NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW ' +
  'SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ ' +
  'VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW').split(' ');

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
export const travelCountryRecords = countryCodes.map((code) => {
  const name = countryNames.of(code);
  return { _id: name, name, code };
}).sort((a, b) => a.name.localeCompare(b.name));
