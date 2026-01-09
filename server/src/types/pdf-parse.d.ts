declare module 'pdf-parse' {
  interface PdfData {
    numpages: number
    numrender: number
    info: {
      PDFFormatVersion?: string
      IsAcroFormPresent?: boolean
      IsXFAPresent?: boolean
      Title?: string
      Author?: string
      Subject?: string
      Keywords?: string
      Creator?: string
      Producer?: string
      CreationDate?: string
      ModDate?: string
    }
    metadata: unknown
    text: string
    version: string
  }

  interface PdfOptions {
    pagerender?: (pageData: unknown) => string
    max?: number
    version?: string
  }

  function pdfParse(dataBuffer: Buffer, options?: PdfOptions): Promise<PdfData>

  export = pdfParse
}
