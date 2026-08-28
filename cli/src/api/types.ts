/** 外层统一响应结构 */
export interface Envelope<T = unknown> {
  timestamp?: number;
  code?: number;
  msg?: string | null;
  data?: T | null;
  files?: unknown;
  version?: string;
}

/** data 内的业务响应通用字段 */
export interface BizData {
  respCode?: string | null;
  respMsg?: string | null;
  success?: boolean;
  code?: string | null;
  message?: string | null;
  total?: number | null;
  state?: string | null;
  hostName?: string | null;
  threadNo?: string | null;
  [key: string]: unknown;
}

export interface PageProjectQuery {
  pageNo: number;
  pageSize: number;
  projectName?: string;
  companyName?: string;
  projectFlow?: string;
  projectProgress?: string;
  projectMember?: string;
}

/** 项目改名预检所需的最小只读快照。 */
export interface ProjectRenameSnapshot {
  projectNo: string;
  projectName: string;
  companyName?: string;
  raw: Record<string, unknown>;
}

export interface ProjectRenamePlan {
  mode: "dry-run" | "apply";
  projectNo: string;
  from: string;
  to: string;
  companyName?: string;
  changes: Array<{
    field: "projectName";
    from: string;
    to: string;
  }>;
}

/**
 * 直投项目详情表单的完整编辑回显（键为 origin.table.field 或字段 vModel，
 * 另含 fileUploadGroup 附件组）。服务端在 form 模型接口中返回，保存时须整体回传。
 */
export type FormJsonData = Record<string, unknown>;

/** 名称字段（项目简称）绑定的两个库表键：改动必须两键同值。 */
export const PROJECT_NAME_KEYS = [
  "investmanage_common.im_project_base_info_a1.project_name",
  "investmanage_common.im_sub_project_info_a1.sub_project_name",
] as const;

export interface DirectProjectFormModelQuery {
  projectNo: string;
}

export interface DirectProjectFormModelData extends BizData {
  bpmFormData?: BpmFormData | null;
  formJsonData?: FormJsonData | null;
}

export interface SaveDirectProjectFormQuery {
  projectNo: string;
  formJson: FormJsonData;
}

export interface SubProjectInfoQuery {
  projectNo: string;
}

export interface SubProjectInfo {
  id?: number | string | null;
  projectNo?: string | null;
  projectFullName?: string | null;
  subProjectName?: string | null;
  [key: string]: unknown;
}

export interface SubProjectInfoData extends BizData {
  imSubProjectInfo?: SubProjectInfo | null;
}

export interface FormModelQuery {
  stepFlag?: string;
  flowType: string;
  flowNode?: string;
}

export interface CashFlowQuery {
  /** 对手方现金流类型编码；空串 "" = 查询该对手方全量类型（实测接口接受空串）。编码字典在生产库 ims_cash_flow_relation。 */
  counterCashFlowType: string;
  dealDate?: string;
  counterPartyType?: string | null;
  counterPartyId: string;
  pageSize: number;
  pageNo: number;
  accountType?: string;
  dealStartDate: string;
  dealEndDate: string;
  modelFlag: string;
}

export interface ValuationQuery {
  pageNo: number;
  pageSize: number;
  projectNo: string;
}

/** 估值修改计划（默认 dry-run，--apply 才写入）。 */
export interface ValuationUpdatePlan {
  mode: "dry-run" | "apply";
  projectNo: string;
  valuationId: number;
  valuedDate: string;
  /** 服务器当前公司估值（校验基准）。 */
  from: string;
  to: string;
}

export interface CashFlowDetail {
  id?: number;
  dealDate?: string | null;
  dealAmt?: number | null;
  currency?: string | null;
  cashFlowType?: string | null;
  counterCashFlowType?: string | null;
  counterPartyId?: string | null;
  counterPartyFullName?: string | null;
  cashFlowFlag?: string | null;
  entityAccountDetail?: string | null;
  counterPartyAccountDetail?: string | null;
  remark?: string | null;
  updateTime?: string | null;
  [key: string]: unknown;
}

export interface ValuationRecord {
  id?: number;
  valuedDate?: string | null;
  valuationMethod?: number | null;
  fundingRound?: string | null;
  companyValuation?: string | null;
  projectValuation?: string | null;
  preValuation?: string | null;
  shareHoldingRatio?: string | null;
  liquidityDiscount?: number | null;
  isLeadInstructor?: number | null;
  coInvestorName?: string | null;
  majorShareholder?: string | null;
  isValuationAdjustmentTriggered?: number | string | null;
  realizedProfit?: string | null;
  netBookValue?: string | null;
  updateTime?: string | null;
  projectNo?: string | null;
  [key: string]: unknown;
}

export interface BpmFormData {
  id?: number;
  name?: string;
  status?: number;
  conf?: string | null;
  fields?: string[] | null;
  remark?: string | null;
}

export interface FormFieldConfig {
  __vModel__?: string;
  tag?: string;
  compTypeLabel?: string;
  uploadType?: string;
  WXMP_show_type?: string;
  __config__?: {
    label?: string;
    required?: boolean;
    span?: number;
    [key: string]: unknown;
  };
  originTableFieldList?: Array<{
    origin?: string;
    tableName?: string;
    fieldName?: string;
    [key: string]: unknown;
  }>;
  [key: string]: unknown;
}

export interface ParsedFormModel {
  formId?: number;
  formName?: string;
  conf: unknown;
  confParseError?: string;
  fields: FormFieldConfig[];
  fieldParseErrors: Array<{ index: number; error: string }>;
}
