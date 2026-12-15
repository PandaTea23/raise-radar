// Reads one Form D (primary_doc.xml): who raised, how much, and the people listed on it.
import { XMLParser } from "fast-xml-parser";

export interface FormDPerson {
  first?: string;
  middle?: string;
  last?: string;
  city?: string;
  state?: string;
  street?: string;
  relationships: string[];   // Executive Officer, Director, Promoter
  clarification?: string;
}

export interface FormD {
  accession: string;
  cik: string;
  name: string;
  city?: string;
  state?: string;
  industry?: string;         // industry group, e.g. "Other Technology" or "Pooled Investment Fund"
  fundType?: string;         // for funds: "Venture Capital Fund", "Private Equity Fund", ...
  isAmendment: boolean;
  firstSale?: string;
  offeringUsd?: number;      // undefined when "Indefinite"
  soldUsd?: number;
  investors?: number;
  yearOfInc?: string;
  people: FormDPerson[];
}

const parser = new XMLParser({
  ignoreAttributes: true,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  isArray: (name) => ["relatedPersonInfo", "relationship", "item"].includes(name),
});

const str = (v: unknown): string | undefined => {
  if (v === null || v === undefined) return undefined;
  const s = String(v).trim();
  return s ? s : undefined;
};
const num = (v: unknown): number | undefined => {
  const s = str(v)?.replace(/[$,]/g, "");
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  return Number(s);
};

export function parseFormD(xml: string, accession: string): FormD | null {
  let doc: any;
  try {
    doc = parser.parse(xml)?.edgarSubmission;
  } catch {
    return null;
  }
  if (!doc) return null;
  const pi = doc.primaryIssuer ?? {};
  const od = doc.offeringData ?? {};
  const amounts = od.offeringSalesAmounts ?? {};
  return {
    accession,
    cik: String(pi.cik ?? "").replace(/^0+/, ""),
    name: str(pi.entityName) ?? "",
    city: str(pi.issuerAddress?.city),
    state: str(pi.issuerAddress?.stateOrCountry),
    industry: str(od.industryGroup?.industryGroupType),
    fundType: str(od.industryGroup?.investmentFundInfo?.investmentFundType),
    isAmendment: str(od.typeOfFiling?.newOrAmendment?.isAmendment) === "true",
    firstSale: str(od.typeOfFiling?.dateOfFirstSale?.value),
    offeringUsd: num(amounts.totalOfferingAmount),
    soldUsd: num(amounts.totalAmountSold),
    investors: num(od.investors?.totalNumberAlreadyInvested),
    yearOfInc: str(pi.yearOfInc?.value),
    people: (doc.relatedPersonsList?.relatedPersonInfo ?? []).map((p: any) => ({
      first: str(p.relatedPersonName?.firstName),
      middle: str(p.relatedPersonName?.middleName),
      last: str(p.relatedPersonName?.lastName),
      city: str(p.relatedPersonAddress?.city),
      state: str(p.relatedPersonAddress?.stateOrCountry),
      street: str(p.relatedPersonAddress?.street1),
      relationships: (p.relatedPersonRelationshipList?.relationship ?? []).map(String),
      clarification: str(p.relationshipClarification),
    })),
  };
}
