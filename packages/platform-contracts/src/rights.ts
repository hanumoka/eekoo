export interface RightsEvent { kind:string; content:string; at:string }
export interface MakerReview {
  id:string; revision:number; version:string; askedAt:string|null; due:string|null;
  outcome:"missing"|"insufficient"|null; history:RightsEvent[];
}
export interface RightsGame {
  id:string; name:string; creator:string|null; ended:boolean; stopped:boolean; revision:number;
  versions:{id:string;label:string}[];
}
export interface RightsReview extends MakerReview {
  email:string; target:string; work:string; reason:string; verifiedAt:string;
  gameId:string|null; versionId:string|null; evidenceDue:string|null;
  attachedAt:string|null; answeredAt:string|null; overdue:boolean; makerOverdue:boolean;
  stopped:boolean; replies:{id:string; mail:string; content:string; at:string}[];
}
export interface RightsInbox { reviews:RightsReview[]; games:RightsGame[] }
