import { IsIn } from 'class-validator';

export const PREDICTION_PICKS = ['HOME', 'DRAW', 'AWAY'] as const;
export type PredictionPick = (typeof PREDICTION_PICKS)[number];

export class CreateMatchPredictionDto {
  @IsIn(PREDICTION_PICKS)
  pick!: PredictionPick;
}
