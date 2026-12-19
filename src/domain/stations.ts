/**
 * Busy Indian railway stations by their codes, for naming a train's two
 * ends ("MMCT" is Mumbai Central). A code not listed is shown as it is.
 */
const RAW: [string, string, string][] = [
  // code, station, city
  ['CSMT', 'Mumbai CSMT', 'Mumbai'],
  ['MMCT', 'Mumbai Central', 'Mumbai'],
  ['LTT', 'Lokmanya Tilak Terminus', 'Mumbai'],
  ['BDTS', 'Bandra Terminus', 'Mumbai'],
  ['DR', 'Dadar', 'Mumbai'],
  ['BCT', 'Mumbai Central', 'Mumbai'],
  ['NDLS', 'New Delhi', 'Delhi'],
  ['NZM', 'Hazrat Nizamuddin', 'Delhi'],
  ['DLI', 'Old Delhi', 'Delhi'],
  ['ANVT', 'Anand Vihar Terminal', 'Delhi'],
  ['DEE', 'Delhi Sarai Rohilla', 'Delhi'],
  ['HWH', 'Howrah', 'Kolkata'],
  ['SDAH', 'Sealdah', 'Kolkata'],
  ['KOAA', 'Kolkata', 'Kolkata'],
  ['MAS', 'Chennai Central', 'Chennai'],
  ['MS', 'Chennai Egmore', 'Chennai'],
  ['SBC', 'KSR Bengaluru', 'Bengaluru'],
  ['YPR', 'Yesvantpur', 'Bengaluru'],
  ['SMVB', 'SMVT Bengaluru', 'Bengaluru'],
  ['SC', 'Secunderabad', 'Hyderabad'],
  ['HYB', 'Hyderabad Deccan', 'Hyderabad'],
  ['KCG', 'Kacheguda', 'Hyderabad'],
  ['PUNE', 'Pune', 'Pune'],
  ['ADI', 'Ahmedabad', 'Ahmedabad'],
  ['ST', 'Surat', 'Surat'],
  ['BRC', 'Vadodara', 'Vadodara'],
  ['RJT', 'Rajkot', 'Rajkot'],
  ['JP', 'Jaipur', 'Jaipur'],
  ['AII', 'Ajmer', 'Ajmer'],
  ['JU', 'Jodhpur', 'Jodhpur'],
  ['UDZ', 'Udaipur City', 'Udaipur'],
  ['KOTA', 'Kota', 'Kota'],
  ['BKN', 'Bikaner', 'Bikaner'],
  ['JSM', 'Jaisalmer', 'Jaisalmer'],
  ['LKO', 'Lucknow', 'Lucknow'],
  ['LJN', 'Lucknow Junction', 'Lucknow'],
  ['CNB', 'Kanpur Central', 'Kanpur'],
  ['PRYJ', 'Prayagraj', 'Prayagraj'],
  ['BSB', 'Varanasi', 'Varanasi'],
  ['DDU', 'Pt. Deen Dayal Upadhyaya', 'Mughalsarai'],
  ['AY', 'Ayodhya Dham', 'Ayodhya'],
  ['GKP', 'Gorakhpur', 'Gorakhpur'],
  ['AGC', 'Agra Cantt', 'Agra'],
  ['MTJ', 'Mathura', 'Mathura'],
  ['GWL', 'Gwalior', 'Gwalior'],
  ['BPL', 'Bhopal', 'Bhopal'],
  ['RKMP', 'Rani Kamlapati', 'Bhopal'],
  ['INDB', 'Indore', 'Indore'],
  ['UJN', 'Ujjain', 'Ujjain'],
  ['JBP', 'Jabalpur', 'Jabalpur'],
  ['NGP', 'Nagpur', 'Nagpur'],
  ['R', 'Raipur', 'Raipur'],
  ['PNBE', 'Patna', 'Patna'],
  ['DBG', 'Darbhanga', 'Darbhanga'],
  ['GAYA', 'Gaya', 'Gaya'],
  ['RNC', 'Ranchi', 'Ranchi'],
  ['TATA', 'Tatanagar', 'Jamshedpur'],
  ['BBS', 'Bhubaneswar', 'Bhubaneswar'],
  ['PURI', 'Puri', 'Puri'],
  ['VSKP', 'Visakhapatnam', 'Visakhapatnam'],
  ['BZA', 'Vijayawada', 'Vijayawada'],
  ['TPTY', 'Tirupati', 'Tirupati'],
  ['GHY', 'Guwahati', 'Guwahati'],
  ['KYQ', 'Kamakhya', 'Guwahati'],
  ['NJP', 'New Jalpaiguri', 'Siliguri'],
  ['ASR', 'Amritsar', 'Amritsar'],
  ['CDG', 'Chandigarh', 'Chandigarh'],
  ['JAT', 'Jammu Tawi', 'Jammu'],
  ['SVDK', 'Katra', 'Katra'],
  ['DDN', 'Dehradun', 'Dehradun'],
  ['HW', 'Haridwar', 'Haridwar'],
  ['KGM', 'Kathgodam', 'Kathgodam'],
  ['RMR', 'Ramnagar', 'Ramnagar'],
  ['KLK', 'Kalka', 'Kalka'],
  ['SML', 'Shimla', 'Shimla'],
  ['MAO', 'Madgaon', 'Goa'],
  ['KRMI', 'Karmali', 'Goa'],
  ['ERS', 'Ernakulam', 'Kochi'],
  ['TVC', 'Thiruvananthapuram', 'Thiruvananthapuram'],
  ['CLT', 'Kozhikode', 'Kozhikode'],
  ['CBE', 'Coimbatore', 'Coimbatore'],
  ['MDU', 'Madurai', 'Madurai'],
  ['MAQ', 'Mangaluru Central', 'Mangaluru'],
  ['MYS', 'Mysuru', 'Mysuru'],
  ['UBL', 'Hubballi', 'Hubballi'],
];

export interface Station {
  code: string;
  name: string;
  city: string;
}

export const STATIONS: Record<string, Station> = Object.fromEntries(RAW.map(([code, name, city]) => [code, { code, name, city }]));

/** "Mumbai Central (MMCT)", or the code alone. */
export function stationLabel(code: string | undefined): string | undefined {
  if (!code) return undefined;
  const s = STATIONS[code.toUpperCase()];
  return s ? `${s.name} (${s.code})` : code.toUpperCase();
}

/** The city a station is in, or the code. */
export function stationCity(code: string | undefined): string | undefined {
  if (!code) return undefined;
  return STATIONS[code.toUpperCase()]?.city ?? code.toUpperCase();
}
