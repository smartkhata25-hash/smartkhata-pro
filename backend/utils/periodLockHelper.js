const PeriodLock = require("../models/PeriodLock");
const { getBusinessDateKey } = require("./businessDate");

const isPeriodLocked = async (userId, date, session = null) => {
  let dateKey = "";

  try {
    dateKey = getBusinessDateKey(date || new Date());
  } catch {
    return false;
  }

  const [year, monthNumber] = dateKey.split("-").map(Number);
  const month = monthNumber - 1;

  const query = PeriodLock.findOne({
    userId,
    year,
    month,
  });
  return Boolean(await (session ? query.session(session) : query));
};

module.exports = { isPeriodLocked };
